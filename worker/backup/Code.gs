/**
 * Arcturus Sheet backup 1.0.0 (17 Dec 2026). A small standalone Apps Script that Oli owns.
 *
 * Every night at about 3:30am London time it asks Arcturus for a copy of everyone's posts and follower counts
 * and writes them into a Google Sheet: one "<Name> Posts" tab and one "<Name> Growth" tab per person, plus an
 * "About" tab saying when it last ran. Each night replaces the last night's copy. If a run fails, it emails Oli.
 * Arcturus itself also keeps 30 nights of full backups inside Cloudflare.
 *
 * Set up (once):
 *   1. script.new, paste this file, Save. Name the project "Arcturus Sheet backup".
 *   2. Run makeKey(). Copy the key from the log into Cloudflare: Workers > arcturus > Settings >
 *      Variables and secrets > Add > Secret, name BACKUP_KEY. Then clear the log.
 *   3. Project Settings > Script Properties: ARCTURUS_URL = https://arcturus.sundaytreat.com and BACKUP_KEY = the same key.
 *   4. Run setup(). It makes the Sheet (or uses SHEET_ID if you add one), runs one backup and sets the nightly trigger.
 */
var VERSION = '1.0.0';
var NOTIFY = 'oliver.clubb@sundaytreat.com';

function props_() { return PropertiesService.getScriptProperties(); }

/** Shows a new random key in the log for BACKUP_KEY. Copy it, then clear the log. */
function makeKey() {
  Logger.log('New key. Put it in Cloudflare as the Secret BACKUP_KEY and in Script Properties as BACKUP_KEY:\n'
    + (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''));
}

/** Run once after filling in Script Properties. */
function setup() {
  var p = props_();
  if (!p.getProperty('ARCTURUS_URL') || !p.getProperty('BACKUP_KEY')) throw new Error('Add ARCTURUS_URL and BACKUP_KEY to Script Properties first.');
  if (!p.getProperty('SHEET_ID')) {
    var ss = SpreadsheetApp.create('🟠 Arcturus backup');
    p.setProperty('SHEET_ID', ss.getId());
  }
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'nightly') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('nightly').timeBased().atHour(3).nearMinute(30).everyDays(1).inTimezone('Europe/London').create();
  Logger.log(run_() + '\nSheet: https://docs.google.com/spreadsheets/d/' + p.getProperty('SHEET_ID'));
}

/** The nightly trigger. */
function nightly() {
  try { run_(); }
  catch (e) {
    MailApp.sendEmail(NOTIFY, 'Arcturus backup did not run', 'Last night\'s copy of Arcturus into Google Sheets failed:\n\n' + e.message
      + '\n\nThe copy from the night before is still in the Sheet, and Arcturus keeps its own backups in Cloudflare.');
    throw e;
  }
}

/** Make a copy now, outside the nightly run. */
function backupNow() { Logger.log(run_()); }

function run_() {
  var p = props_();
  var url = String(p.getProperty('ARCTURUS_URL')).replace(/\/+$/, '') + '/api/backup';
  var res = UrlFetchApp.fetch(url, { headers: { 'X-Backup-Key': p.getProperty('BACKUP_KEY') }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('Arcturus answered ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 200));
  var data = JSON.parse(res.getContentText());
  if (!data.ok) throw new Error(data.error || 'Arcturus did not send a backup.');
  var ss = SpreadsheetApp.openById(p.getProperty('SHEET_ID'));
  var lines = [];
  data.people.forEach(function (person) {
    var name = String(person.name || person.email).split(/\s+/)[0];
    write_(ss, name + ' Posts', data.post_columns, person.posts);
    write_(ss, name + ' Growth', data.growth_columns, person.growth);
    lines.push([person.name, person.email, person.posts.length, person.growth.length]);
  });
  write_(ss, 'About', ['Person', 'Email', 'Posts', 'Growth rows'], lines);
  var about = ss.getSheetByName('About');
  about.getRange(lines.length + 3, 1, 2, 1).setValues([['Copied from Arcturus at ' + data.at + ' (UTC). Replaced every night; edits here are not sent back.'],
    ['Arcturus Sheet backup ' + VERSION]]);
  ss.setActiveSheet(about); ss.moveActiveSheet(1);
  var blank = ss.getSheetByName('Sheet1'); if (blank && ss.getSheets().length > 1) ss.deleteSheet(blank);
  return 'Backed up ' + lines.map(function (l) { return l[0] + ' ' + l[2] + ' posts'; }).join(', ') + ' at ' + data.at + '.';
}

function write_(ss, title, cols, rows) {
  var sh = ss.getSheetByName(title) || ss.insertSheet(title);
  sh.clearContents();
  var all = [cols].concat(rows.map(function (r) { return r.map(function (v) { return typeof v === 'string' && v.length > 49000 ? v.slice(0, 49000) : v; }); }));
  sh.getRange(1, 1, all.length, cols.length).setValues(all);
  sh.setFrozenRows(1);
  sh.getRange(1, 1, 1, cols.length).setFontWeight('bold');
}
