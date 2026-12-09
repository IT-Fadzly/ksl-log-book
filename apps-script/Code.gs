/**
 * KSL IT Service Request Form — Apps Script
 * ---------------------------------------------------------------------
 * THE LOG BOOK NOW LIVES IN FIREBASE (Firestore). This script is kept for:
 *   1. push alerts to staff phones (it holds the Firebase service account,
 *      which must never be in a web page), and
 *   2. migrateToFirestore(): copies every row of this sheet into Firestore,
 *      once. Run it from the editor; it is safe to run again.
 * The sheet API below is switched off (SHEET_API = false), so the sheet can
 * no longer be read or written through the web app. Everything under
 * "sheet API" is left in place only so it can be switched back on.
 *
 * Push actions accepted on POST:
 *   {action:'notifyJob', id}          → ring the staff phones about a new job
 *                                       (the job is read back from Firestore)
 *   {action:'notify'|'saveToken'|'dropToken'|'testNotify', idToken, ...}
 *                                     → alert settings; idToken must belong
 *                                       to someone on the staff list
 * ---------------------------------------------------------------------
 * The original notes on the sheet backend follow.
 *
 * Paste this into  Extensions → Apps Script  ON THE SHEET ITSELF (that
 * makes the script "bound" to the sheet, which is what keeps the
 * permission request down to a single, narrow scope), then
 * Deploy → New deployment → Web app  (Execute as: Me, Access: Anyone).
 * Copy the /exec URL into the app's "Sheet" tab.
 *
 * Permissions: spreadsheets.currentonly, i.e. "this spreadsheet, nothing
 * else" — no Drive access, no access to your other files — plus
 * script.external_request, used only to send new-request alerts through
 * Firebase Cloud Messaging. You grant them once; people using the app never
 * see a prompt.
 *
 * Actions accepted on POST (body is JSON sent as text/plain):
 *   {action:'ping'}                    → connection test
 *   {action:'append', entry:{...}}     → add a row (idempotent by entry.id)
 *   {action:'update', entry:{...}}     → update the row with that id
 *   {action:'list', lite:true}         → rows without the images (fast)
 *   {action:'media', ids:[...]}        → the images for those rows, on demand
 *   {action:'rev'}                     → a revision marker, for cheap polling
 *
 * Live updates: clients poll 'rev' every 15-30s and pull the full list only
 * when it moves. onEdit keeps that marker honest when a person types into the
 * sheet directly. onChange is optional — add it under Triggers to catch rows
 * inserted or deleted by hand.
 *   {action:'start', id:'...'}         → IT picks the job up; starts the clock
 *   {action:'finish', id:'...'}        → stamp the finish time and duration
 *   {action:'delete', id:'...'}        → remove a row and its pictures
 *   {action:'notify'} / {action:'saveToken', token, click} /
 *   {action:'dropToken', token} / {action:'testNotify'}
 *                                      → the admin phones new requests are pushed to
 *
 * 'update' and 'delete' are the admin actions. Set ADMIN_KEY below and they
 * require it; 'append' and 'list' stay open so the log book itself works.
 */

var TAB_NAME = 'Log Book';
var SETTINGS_TAB = 'Settings';             // the look of the app: logo, name, placement
var SECRET    = '';                        // set a string here + in the app to lock it down
var ADMIN_KEY = '';                        // set a passphrase to gate edit + delete
var MAX_LIST = 10000;
var SHEET_API = false;                     // true = the old sheet actions work again

/* The Firebase web API key — the same public value as in firebase-config.js.
   Used only to check a staff member's sign-in with Google. */
var FIREBASE_API_KEY = 'AIzaSyAh0ND2lt1dDU9LvNl9xEXltmeVklHElDI';

/* The first admin: type YOUR Google email here before running
   migrateToFirestore(). After that, admins are managed on the Admin page. */
var FIRST_ADMIN = '';
var IMAGES   = true;                       // false = store "(signed)" text instead of the image

var HEADERS = [
  'Entry ID', 'Ticket', 'Date', 'Time', 'Name', 'Department', 'Category',
  'Priority', 'Request', 'Status', 'Signature', 'Photo', 'Device', 'Created',
  'Synced At', 'Signature Data', 'Photo Data', 'Time Out', 'Time Returned',
  'Duration', 'Started At', 'Finished At', 'Resolution', 'Paused At', 'Held Ms',
  'Hold Log'
];
var COL_SIGNATURE = 11;
var COL_PHOTO     = 12;
var COL_SIG_DATA   = 16;     /* hidden: the signature as a data URL, so other
                                devices can read it back - an inserted picture
                                cannot be read by the API, only written */
var COL_PHOTO_DATA = 17;     /* hidden: same idea for the photo */
var CELL_LIMIT    = 45000;   /* a cell holds 50,000 chars; leave headroom */

/* The clock is kept by this script, not by the phone: a task starts when the
   row is appended and stops when 'finish' arrives, so every duration is
   measured on one clock no matter whose device filed it. */
var COL_STATUS    = 10;
var COL_TIME_OUT  = 18;
var COL_TIME_BACK = 19;
var COL_DURATION  = 20;
var COL_STARTED   = 21;
var COL_FINISHED  = 22;
var COL_RESOLUTION = 23;   /* what IT wrote as the job was closed: what the
                              problem turned out to be, or how it was fixed */

/* A job that waits overnight for a part is not a job being worked on, so the
   clock can be held. 'Paused At' is the moment it went on hold and is empty
   whenever the clock is running; 'Held Ms' is the time already spent on hold
   across every earlier pause. The worked time is therefore
       (finish or now) − start − held − (now − pausedAt, if on hold)
   and the calendar days it spanned are counted separately: the two answer
   different questions, and a job held over a weekend needs both. */
var COL_PAUSED = 24;
var COL_HELD   = 25;

/* Every hold and resume, with its date and time, so the record says when
   the job stopped and started again rather than only how long it waited.
   Kept as JSON: [[pausedISO, resumedISO], ...], the second empty while the
   hold is still open. */
var COL_HOLDS = 26;

function holds_(v) {
  try { var a = JSON.parse(String(v || '[]')); return Array.isArray(a) ? a : []; }
  catch (e) { return []; }
}

/* New columns are appended, never inserted: the row layout is addressed by
   position, so moving a column would misread every existing row. */

/* ── entry points ──────────────────────────────────────────────────── */

/* Only writes queue for the lock. Reads never change a row, and the polling
   from every open screen would otherwise stand in line behind a slow append
   (inserting a picture takes seconds) until it timed out. */
var WRITES = ['append', 'update', 'start', 'pause', 'resume', 'finish', 'delete', 'saveSettings', 'saveToken', 'dropToken'];

function doPost(e) {
  var lock = null;
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (WRITES.indexOf(body.action) !== -1) {
      lock = LockService.getScriptLock();
      lock.waitLock(28000);
    }

    if (SHEET_API_ACTIONS.indexOf(body.action) !== -1 && !SHEET_API) {
      return reply({ ok: false, error: 'The Google Sheet is retired — the log book is in Firebase now' });
    }
    if (PUSH_ACTIONS.indexOf(body.action) !== -1 && !staffEmail_(body.idToken)) {
      return reply({ ok: false, error: 'Sign in with a staff account first' });
    }

    if (SECRET && body.secret !== SECRET) return reply({ ok: false, error: 'Bad secret' });

    var admin = ['update', 'delete', 'saveSettings', 'notify', 'saveToken', 'dropToken', 'testNotify'].indexOf(body.action) !== -1;
    if (admin && ADMIN_KEY && body.key !== ADMIN_KEY) {
      return reply({ ok: false, error: 'Admin key required' });
    }

    switch (body.action) {
      case 'ping':   return reply(ping_());
      case 'notifyJob': return reply(notifyJob_(body.id));
      case 'append':
        var added = append_(body.entry);
        /* The row is safely in; let the next writer in before calling out to
           Firebase, so a slow push never holds up anyone else's entry. */
        if (added.ok && added.created) {
          if (lock) { try { lock.releaseLock(); } catch (ignore) {} lock = null; }
          notifyNew_(body.entry);
        }
        return reply(added);
      case 'notify':     return reply(notifySettings_());
      case 'saveToken':  return reply(saveToken_(body.token, body.click));
      case 'dropToken':  return reply(dropToken_(body.token));
      case 'testNotify': return reply(push_({ title: 'KSL IT Service Request', body: '✅ Test alert — this phone will be told about new requests.', tag: 'test' }));
      case 'update': return reply(update_(body.entry));
      case 'start':  return reply(start_(body.id));
      case 'pause':  return reply(pause_(body.id));
      case 'resume': return reply(resume_(body.id));
      case 'finish': return reply(finish_(body.id, body.note));
      case 'delete': return reply(delete_(body.id));
      case 'list':   return reply(list_(body.lite));
      case 'media':  return reply(media_(body.ids));
      case 'rev':    return reply(rev_());
      case 'settings':     return reply(settings_());
      case 'saveSettings': return reply(saveSettings_(body.settings));
      default:       return reply({ ok: false, error: 'Unknown action: ' + body.action });
    }
  } catch (err) {
    return reply({ ok: false, error: String(err && err.message || err) });
  } finally {
    if (lock) try { lock.releaseLock(); } catch (ignore) {}
  }
}

var SHEET_API_ACTIONS = ['append', 'update', 'start', 'pause', 'resume', 'finish', 'delete',
                         'list', 'media', 'rev', 'settings', 'saveSettings'];
var PUSH_ACTIONS = ['notify', 'saveToken', 'dropToken', 'testNotify'];

/** Opening the /exec URL in a browser shows a health check. */
function doGet() {
  return reply({ ok: true, service: 'KSL IT Service Request alerts', firebase: !!serviceAccount_() });
}

/* ── actions ───────────────────────────────────────────────────────── */

/**
 * A marker that changes whenever a row does. Clients poll this instead of
 * re-downloading the whole log book: it touches script properties only, never
 * the spreadsheet, so it costs almost no execution time.
 */
function rev_() {
  var p = PropertiesService.getScriptProperties();
  return { ok: true, rev: p.getProperty('rev') || '0' };
}

/**
 * Typing straight into the sheet has to count as a change too, otherwise the
 * app would only notice edits it made itself. This is a simple trigger: it
 * runs on every manual edit, with no installation step.
 */
function onEdit(e) {
  try {
    if (e && e.range && e.range.getSheet().getName() !== TAB_NAME) return;
    bump_();
  } catch (ignore) {}
}

/** Fires on structural changes — rows inserted or removed by hand. */
function onChange(e) {
  bump_();
}

/** Called after anything that changes a row. */
function bump_() {
  try {
    PropertiesService.getScriptProperties().setProperty('rev', String(Date.now()));
  } catch (ignore) {}
}

function ping_() {
  var s = sheet_();
  return { ok: true, sheet: s.getParent().getName(), tab: s.getName(), rows: Math.max(0, s.getLastRow() - 1) };
}

function append_(entry) {
  if (!entry || !entry.id) return { ok: false, error: 'entry.id is required' };
  var s = sheet_();
  if (findRow_(s, entry.id)) return update_(entry);      // already there → treat as an update

  // Filing a request does not start the clock: the job is waiting until
  // someone at the IT Desk picks it up.
  s.appendRow(toRow_(entry));
  var row = s.getLastRow();
  attach_(s, row, entry);
  bump_();
  return { ok: true, row: row, id: entry.id, created: true };
}

function update_(entry) {
  if (!entry || !entry.id) return { ok: false, error: 'entry.id is required' };
  var s = sheet_();
  var row = findRow_(s, entry.id);
  if (!row) return append_(entry);

  var existing = s.getRange(row, 1, 1, HEADERS.length).getValues()[0];
  s.getRange(row, 1, 1, HEADERS.length).setValues([toRow_(entry, existing)]);
  attach_(s, row, entry);
  bump_();
  return { ok: true, row: row, id: entry.id };
}

/** Start the clock: IT has picked the job up. */
function start_(id) {
  if (!id) return { ok: false, error: 'id is required' };
  var s = sheet_();
  var row = findRow_(s, id);
  if (!row) return { ok: false, error: 'Not found: ' + id };

  var vals = s.getRange(row, 1, 1, HEADERS.length).getValues()[0];
  if (vals[COL_STARTED - 1]) return { ok: false, error: 'This job is already started' };
  if (vals[COL_FINISHED - 1]) return { ok: false, error: 'This job is already finished' };

  var now = new Date();
  s.getRange(row, COL_TIME_OUT).setValue(fmtTime_(now));
  s.getRange(row, COL_STARTED).setValue(now);
  s.getRange(row, COL_STATUS).setValue('In Progress');

  bump_();
  return { ok: true, id: id, row: row, timeOut: fmtTime_(now), startedAt: now.toISOString(), status: 'In Progress' };
}

/** Hold the clock: the job is still open, but nobody is working on it. */
function pause_(id) {
  if (!id) return { ok: false, error: 'id is required' };
  var s = sheet_();
  var row = findRow_(s, id);
  if (!row) return { ok: false, error: 'Not found: ' + id };

  var vals = s.getRange(row, 1, 1, HEADERS.length).getValues()[0];
  if (vals[COL_FINISHED - 1]) return { ok: false, error: 'This job is already finished' };
  if (!vals[COL_STARTED - 1]) return { ok: false, error: 'Press Start before holding this job' };
  if (vals[COL_PAUSED - 1]) return { ok: false, error: 'This job is already on hold' };

  var now = new Date();
  var log = holds_(vals[COL_HOLDS - 1]);
  log.push([now.toISOString(), '']);
  s.getRange(row, COL_PAUSED).setValue(now);
  s.getRange(row, COL_HOLDS).setValue(JSON.stringify(log));
  s.getRange(row, COL_STATUS).setValue('On Hold');

  bump_();
  return {
    ok: true, id: id, row: row, status: 'On Hold',
    pausedAt: now.toISOString(), heldMs: Number(vals[COL_HELD - 1] || 0), holds: log
  };
}

/** Start the clock again, and keep the time spent waiting out of the total. */
function resume_(id) {
  if (!id) return { ok: false, error: 'id is required' };
  var s = sheet_();
  var row = findRow_(s, id);
  if (!row) return { ok: false, error: 'Not found: ' + id };

  var vals = s.getRange(row, 1, 1, HEADERS.length).getValues()[0];
  if (vals[COL_FINISHED - 1]) return { ok: false, error: 'This job is already finished' };
  if (!vals[COL_PAUSED - 1]) return { ok: false, error: 'This job is not on hold' };

  var now = new Date();
  var held = Number(vals[COL_HELD - 1] || 0) + (now.getTime() - new Date(vals[COL_PAUSED - 1]).getTime());

  var log = closeHold_(vals, now);
  s.getRange(row, COL_HELD).setValue(held);
  s.getRange(row, COL_PAUSED).setValue('');
  s.getRange(row, COL_HOLDS).setValue(JSON.stringify(log));
  s.getRange(row, COL_STATUS).setValue('In Progress');

  bump_();
  return { ok: true, id: id, row: row, status: 'In Progress', pausedAt: '', heldMs: held, holds: log };
}

/* Stamp the end of the open hold. A row held before the log existed has no
   entry yet, so one is made from 'Paused At'. */
function closeHold_(vals, now) {
  var log = holds_(vals[COL_HOLDS - 1]);
  var last = log[log.length - 1];
  if (last && !last[1]) last[1] = now.toISOString();
  else log.push([new Date(vals[COL_PAUSED - 1]).toISOString(), now.toISOString()]);
  return log;
}

/** Stop the clock on a task: finish time, duration, and status Resolved. */
function finish_(id, note) {
  if (!id) return { ok: false, error: 'id is required' };
  var s = sheet_();
  var row = findRow_(s, id);
  if (!row) return { ok: false, error: 'Not found: ' + id };

  var vals = s.getRange(row, 1, 1, HEADERS.length).getValues()[0];
  if (vals[COL_FINISHED - 1]) return { ok: false, error: 'This task is already finished' };
  if (!vals[COL_STARTED - 1]) return { ok: false, error: 'Press Start before finishing this job' };

  var started = new Date(vals[COL_STARTED - 1]);
  var now = new Date();

  /* Finishing a job that is still on hold closes that hold first, so the
     waiting never lands in the worked time. */
  var held = Number(vals[COL_HELD - 1] || 0);
  if (vals[COL_PAUSED - 1]) held += now.getTime() - new Date(vals[COL_PAUSED - 1]).getTime();

  var worked = Math.max(0, now.getTime() - started.getTime() - held);
  var dur = humanDur_(worked);
  var days = daysBetween_(started, now);

  /* The closing note is optional — a job that is simply done should not be
     held up for want of something to say about it. */
  var resolution = String(note == null ? '' : note).trim().slice(0, 2000);
  var log = holds_(vals[COL_HOLDS - 1]);
  if (vals[COL_PAUSED - 1]) {                // finished from hold: it was never resumed
    log = closeHold_(vals, now);
    log[log.length - 1][2] = 'finished';
  }

  s.getRange(row, COL_TIME_BACK).setValue(fmtTime_(now));
  s.getRange(row, COL_DURATION).setValue(dur);
  s.getRange(row, COL_FINISHED).setValue(now);
  s.getRange(row, COL_STATUS).setValue('Resolved');
  s.getRange(row, COL_PAUSED).setValue('');
  s.getRange(row, COL_HELD).setValue(held);
  if (log.length) s.getRange(row, COL_HOLDS).setValue(JSON.stringify(log));
  if (resolution) s.getRange(row, COL_RESOLUTION).setValue(resolution);

  bump_();
  return {
    ok: true, id: id, row: row, resolution: resolution, days: days,
    timeReturned: fmtTime_(now), duration: dur, finishedAt: now.toISOString(),
    pausedAt: '', heldMs: held, holds: log, status: 'Resolved'
  };
}

/** Calendar days a job spanned, counting both ends: same day is 1. */
function daysBetween_(a, b) {
  var d0 = new Date(a.getFullYear(), a.getMonth(), a.getDate()).getTime();
  var d1 = new Date(b.getFullYear(), b.getMonth(), b.getDate()).getTime();
  return Math.max(1, Math.round((d1 - d0) / 86400000) + 1);
}

/** 5_700_000 ms -> "1h 35m". Anything under a minute reads as "just now". */
function humanDur_(ms) {
  var mins = Math.max(0, Math.round(ms / 60000));
  if (mins < 1) return 'under a minute';
  var d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
  if (d) return d + 'd ' + h + 'h';
  if (h) return h + 'h ' + m + 'm';
  return m + 'm';
}

/** Remove a row and any pictures anchored to it. */
function delete_(id) {
  if (!id) return { ok: false, error: 'id is required' };
  var s = sheet_();
  var row = findRow_(s, id);
  if (!row) return { ok: false, error: 'Not found: ' + id };

  try {
    var imgs = s.getImages();
    for (var i = 0; i < imgs.length; i++) {
      if (imgs[i].getAnchorCell().getRow() === row) imgs[i].remove();
    }
  } catch (ignore) {}                       // a stuck picture must not block the delete

  s.deleteRow(row);
  bump_();
  return { ok: true, deleted: id, row: row };
}

/**
 * The listing. In lite mode the signature and photo are left out and only a
 * flag says they exist — a row with images is 20-45 KB, so sending them on
 * every refresh is what makes the app feel slow. The pictures are fetched
 * separately, for the handful of rows actually on screen.
 */
function list_(lite) {
  var s = sheet_();
  var last = s.getLastRow();
  if (last < 2) return { ok: true, rows: [] };

  var start = Math.max(2, last - MAX_LIST + 1);
  var n = last - start + 1;

  /* Two narrow reads rather than one wide one. Columns 16 and 17 hold the
     pictures as data URLs — up to CELL_LIMIT characters each — and a listing
     never sends them, so reading them cost every refresh its speed and bought
     nothing. Columns 11 and 12 carry the cheap 'signed' / 'photo' markers,
     which is all the app needs in order to know a picture exists. */
  var head = s.getRange(start, 1, n, 14).getValues();             // Entry ID → Created
  var tail = s.getRange(start, COL_TIME_OUT, n, 9).getValues();   // Time Out → Hold Log
  var pics = lite ? null : s.getRange(start, COL_SIG_DATA, n, 2).getValues();

  // One malformed cell must not cost the whole listing, so each row is
  // mapped defensively and a row that still fails is skipped.
  var rows = [];
  for (var i = 0; i < n; i++) {
    try {
      var r = head[i], t = tail[i];
      if (!r[0]) continue;
      rows.push({
        id: String(r[0]), ticket: String(r[1]),
        date: fmtDate_(r[2]), time: fmtTime_(r[3]),
        name: String(r[4]), department: String(r[5]), category: String(r[6]),
        priority: String(r[7]), request: String(r[8]), status: String(r[9]) || 'Open',
        signature: pics ? String(pics[i][0] || '') : '',   // readable copies - the pictures
        photo:     pics ? String(pics[i][1] || '') : '',   // in the cells cannot be read back
        hasSignature: !!r[10], hasPhoto: !!r[11],
        timeOut: fmtTime_(t[0]), timeReturned: fmtTime_(t[1]),
        duration: String(t[2] || ''),
        startedAt: iso_(t[3]), finishedAt: iso_(t[4]),
        resolution: String(t[5] || ''),
        pausedAt: iso_(t[6]), heldMs: Number(t[7] || 0), holds: holds_(t[8]),
        device: String(r[12]), created: iso_(r[13])
      });
    } catch (ignore) {}
  }

  return { ok: true, rows: rows };
}

/** The images for a handful of rows, by id. Capped so one call stays small. */
function media_(ids) {
  if (!ids || !ids.length) return { ok: true, media: {} };
  var s = sheet_();
  var last = s.getLastRow();
  if (last < 2) return { ok: true, media: {} };

  var wanted = {};
  for (var i = 0; i < Math.min(ids.length, 20); i++) wanted[String(ids[i])] = true;

  /* Find the rows by reading the id column alone. Reading the whole sheet to
     answer for twenty entries is what made this call slower with every row
     added — and it dragged every stored picture along to do it. */
  var idCol = s.getRange(2, 1, last - 1, 1).getValues();
  var hits = [];
  for (var j = 0; j < idCol.length; j++) {
    var id = String(idCol[j][0]);
    if (id && wanted[id]) hits.push({ row: j + 2, id: id });
  }

  /* Now the pictures, in runs of neighbouring rows. A page of entries is
     usually one such run, so this is usually a single read; rows scattered by
     a filter cost one read each, and never more than one per entry. Only rows
     that were actually asked for are read — these cells are large enough that
     reaching over a gap to save a call would cost more than the call. */
  var out = {};
  for (var k = 0; k < hits.length; k++) {
    var first = k;
    while (k + 1 < hits.length && hits[k + 1].row - hits[k].row <= 1) k++;
    var from = hits[first].row, span = hits[k].row - from + 1;
    var block = s.getRange(from, COL_SIG_DATA, span, 2).getValues();
    for (var m = first; m <= k; m++) {
      var cells = block[hits[m].row - from];
      out[hits[m].id] = { signature: String(cells[0] || ''), photo: String(cells[1] || '') };
    }
  }
  return { ok: true, media: out };
}

/* ── how the app looks ─────────────────────────────────────────────────
   The logo and the name live in the sheet beside the entries, so the app
   can be rebranded without touching the code or redeploying anything. It is
   a second tab rather than more columns on the first: it holds one of each
   thing, not one per entry, and the Log Book tab is addressed by position.
   The tab is hidden — it is written through the admin page, not by hand. */
function settingsSheet_() {
  var ss = SpreadsheetApp.getActive();
  var s = ss.getSheetByName(SETTINGS_TAB);
  if (!s) {
    s = ss.insertSheet(SETTINGS_TAB);
    s.getRange(1, 1, 1, 2).setValues([['Key', 'Value']])
      .setFontWeight('bold').setBackground('#0e1424').setFontColor('#e7eefc');
    s.setFrozenRows(1);
    s.setColumnWidth(1, 150);
    try { s.hideSheet(); } catch (ignore) {}
  }
  return s;
}

function settings_() {
  var s = settingsSheet_();
  var last = s.getLastRow();
  var out = {};
  if (last >= 2) {
    var v = s.getRange(2, 1, last - 1, 2).getValues();
    for (var i = 0; i < v.length; i++) {
      if (v[i][0]) out[String(v[i][0])] = String(v[i][1] == null ? '' : v[i][1]);
    }
  }
  return { ok: true, settings: out };
}

/** Merge a patch into the stored settings. A key set to '' is cleared. */
function saveSettings_(patch) {
  if (!patch) return { ok: false, error: 'settings are required' };
  var s = settingsSheet_();
  var cur = settings_().settings;

  for (var k in patch) {
    if (!patch.hasOwnProperty(k)) continue;
    var v = String(patch[k] == null ? '' : patch[k]);
    if (v.length > CELL_LIMIT) return { ok: false, error: 'That picture is too large to store' };
    cur[k] = v;
  }

  var keys = [];
  for (var key in cur) if (cur.hasOwnProperty(key) && cur[key] !== '') keys.push(key);

  if (s.getLastRow() > 1) s.getRange(2, 1, s.getLastRow() - 1, 2).clearContent();
  if (keys.length) {
    s.getRange(2, 1, keys.length, 2).setValues(keys.map(function (key) { return [key, cur[key]]; }));
  }
  bump_();
  return { ok: true, settings: settings_().settings };
}

/* ── push to the admin's phone ─────────────────────────────────────────
   Firebase Cloud Messaging. Each admin phone that turns alerts on registers
   with Firebase and hands this script its token; a new request is then sent
   to every token through the FCM HTTP v1 API.

   Sending needs the Firebase project's service account. Its JSON key goes
   under Project Settings → Script properties as FCM_SERVICE_ACCOUNT — typed
   in there by hand, so the private key never travels through the app and no
   action ever returns it. The script signs its own short-lived access token
   with that key, which is why no Google sign-in or extra scope is needed. */
var FCM_KEY_PROP = 'FCM_SERVICE_ACCOUNT';
var FCM_TOKENS   = 'fcmTokens';
var FCM_MAX      = 20;                     // phones; one property holds them all

function serviceAccount_() {
  var raw = PropertiesService.getScriptProperties().getProperty(FCM_KEY_PROP);
  if (!raw) return null;
  try {
    var sa = JSON.parse(raw);
    return (sa.client_email && sa.private_key && sa.project_id) ? sa : null;
  } catch (err) { return null; }
}

function tokens_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(FCM_TOKENS) || '[]'); }
  catch (err) { return []; }
}

function setTokens_(list) {
  PropertiesService.getScriptProperties().setProperty(FCM_TOKENS, JSON.stringify(list.slice(-FCM_MAX)));
}

function notifySettings_() {
  var sa = serviceAccount_();
  return { ok: true, configured: !!sa, project: sa ? sa.project_id : '', devices: tokens_().length };
}

/** A phone turning alerts on. The newest copy of a token goes to the end,
    so when the list is full it is the longest-silent phone that drops off. */
function saveToken_(token, click) {
  token = String(token || '');
  if (!/^[\w:-]{20,4096}$/.test(token)) return { ok: false, error: 'That is not a Firebase token' };
  var link = (click && /^https:\/\//.test(click)) ? String(click).slice(0, 300) : '';
  var list = tokens_().filter(function (x) { return x.t !== token; });
  // each phone opens the page it turned alerts on from: IT Desk or Admin
  list.push({ t: token, at: new Date().toISOString(), c: link });
  setTokens_(list);
  if (link) PropertiesService.getScriptProperties().setProperty('fcmClick', link);
  return notifySettings_();
}

function dropToken_(token) {
  setTokens_(tokens_().filter(function (x) { return x.t !== String(token || ''); }));
  return notifySettings_();
}

/** An OAuth token for FCM and Firestore, signed with the service account and
    kept for 50 minutes — every call after the first skips the round trip. */
function fcmAccess_(sa) {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('gAccess');
  if (hit) return hit;

  var now = Math.floor(Date.now() / 1000);
  var b64 = function (o) { return Utilities.base64EncodeWebSafe(JSON.stringify(o)).replace(/=+$/, ''); };
  var unsigned = b64({ alg: 'RS256', typ: 'JWT' }) + '.' + b64({
    iss: sa.client_email, aud: 'https://oauth2.googleapis.com/token',
    scope: 'https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/datastore',
    iat: now, exp: now + 3600
  });
  var sig = Utilities.base64EncodeWebSafe(Utilities.computeRsaSha256Signature(unsigned, sa.private_key)).replace(/=+$/, '');

  var res = UrlFetchApp.fetch('https://oauth2.googleapis.com/token', {
    method: 'post', muteHttpExceptions: true,
    payload: { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + sig }
  });
  var d = {};
  try { d = JSON.parse(res.getContentText()); } catch (ignore) {}
  if (!d.access_token) throw new Error('Firebase sign-in failed: ' + (d.error_description || d.error || res.getResponseCode()));
  cache.put('gAccess', d.access_token, 3000);
  return d.access_token;
}

/**
 * Send one alert to every registered phone. A token Firebase no longer
 * knows — the app was uninstalled, or alerts were switched off in the
 * browser — is dropped, so the list cleans itself.
 */
function push_(note) {
  var sa = serviceAccount_();
  if (!sa) return { ok: false, error: 'Firebase is not set up — add ' + FCM_KEY_PROP + ' under Script properties' };
  var list = tokens_();
  if (!list.length) return { ok: false, error: 'No phone has turned alerts on yet' };

  var access = fcmAccess_(sa);
  var fallback = PropertiesService.getScriptProperties().getProperty('fcmClick') || '';
  var url = 'https://fcm.googleapis.com/v1/projects/' + sa.project_id + '/messages:send';

  var reqs = list.map(function (x) {
    var click = x.c || fallback;
    var icon = click ? click.replace(/[^\/]*$/, 'assets/icons/icon-192.png') : '';
    var webpush = {
      headers: { Urgency: note.urgent ? 'high' : 'normal' },
      notification: { tag: note.tag || 'ksl', renotify: true, requireInteraction: !!note.urgent }
    };
    if (icon) webpush.notification.icon = icon;
    if (click) webpush.fcm_options = { link: click };
    return {
      url: url, method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + access },
      payload: JSON.stringify({ message: {
        token: x.t,
        notification: { title: note.title, body: note.body },
        data: note.data || {},
        webpush: webpush
      } })
    };
  });

  var res = UrlFetchApp.fetchAll(reqs);
  var sent = 0, dead = {}, why = '';
  for (var i = 0; i < res.length; i++) {
    var code = res[i].getResponseCode(), text = res[i].getContentText();
    if (code < 300) { sent++; continue; }
    if (code === 404 || /UNREGISTERED|not a valid FCM registration token/i.test(text)) dead[list[i].t] = true;
    else why = 'FCM replied ' + code + ': ' + text.slice(0, 200);
  }
  if (Object.keys(dead).length) {
    // re-read: a phone may have registered while these were in flight
    setTokens_(tokens_().filter(function (x) { return !dead[x.t]; }));
  }
  if (!sent) return { ok: false, error: why || 'No phone could be reached — turn alerts on again' };
  return { ok: true, sent: sent, failed: list.length - sent };
}

function notifyNew_(e) {
  try {
    var req = String(e.request || '');
    return push_({
      title: (e.priority === 'Critical' ? '🚨 ' : '') + 'New request · ' + (e.ticket || ''),
      body: (e.name || '?') + ' · ' + (e.department || '?') + ' · ' + (e.priority || '') + '\n' +
            (req.length > 200 ? req.slice(0, 200) + '…' : req),
      urgent: e.priority === 'Critical' || e.priority === 'High',
      tag: 'req-' + (e.id || ''),
      data: { id: String(e.id || ''), ticket: String(e.ticket || '') }
    });
  } catch (err) {                           // a missed push must never cost the entry
    return { ok: false, error: String(err && err.message || err) };
  }
}

/* ── Firestore ─────────────────────────────────────────────────────────
   The log book's database. This script reaches it over the REST API with the
   same service account that sends the alerts, which is why it can read the
   staff list and copy the sheet across: the service account is not bound by
   firestore.rules — those apply to the web pages. */

function fsBase_(sa) {
  return 'https://firestore.googleapis.com/v1/projects/' + sa.project_id + '/databases/(default)/documents';
}
function fsName_(sa, path) {
  return 'projects/' + sa.project_id + '/databases/(default)/documents/' + path;
}

/** A plain value → a Firestore value. Dates become timestamps. */
function fsVal_(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return (v % 1 === 0) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(fsVal_) } };
  if (typeof v === 'object') {
    var f = {};
    for (var k in v) if (v.hasOwnProperty(k)) f[k] = fsVal_(v[k]);
    return { mapValue: { fields: f } };
  }
  return { stringValue: String(v) };
}

/** A Firestore value → a plain one. Timestamps come back as ISO strings. */
function fsPlain_(x) {
  if (!x) return null;
  if ('stringValue' in x) return x.stringValue;
  if ('integerValue' in x) return Number(x.integerValue);
  if ('doubleValue' in x) return x.doubleValue;
  if ('booleanValue' in x) return x.booleanValue;
  if ('timestampValue' in x) return x.timestampValue;
  if ('arrayValue' in x) return (x.arrayValue.values || []).map(fsPlain_);
  if ('mapValue' in x) return fsFields_(x.mapValue.fields);
  return null;
}
function fsFields_(fields) {
  var o = {};
  for (var k in (fields || {})) if (fields.hasOwnProperty(k)) o[k] = fsPlain_(fields[k]);
  return o;
}

function fsCall_(method, url, body) {
  var sa = serviceAccount_();
  if (!sa) throw new Error('Firebase is not set up — add ' + FCM_KEY_PROP + ' under Script properties');
  var opt = { method: method, muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + fcmAccess_(sa) } };
  if (body) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(body); }
  var res = UrlFetchApp.fetch(url, opt);
  var data = {};
  try { data = JSON.parse(res.getContentText() || '{}'); } catch (ignore) {}
  return { code: res.getResponseCode(), data: data };
}

/** One document as a plain object, or null if there is none. */
function fsGet_(path) {
  var sa = serviceAccount_();
  var r = fsCall_('get', fsBase_(sa) + '/' + path);
  if (r.code === 404) return null;
  if (r.code >= 300) throw new Error('Firestore said ' + r.code + ': ' + JSON.stringify(r.data).slice(0, 300) + fsHint_(r));
  return fsFields_(r.data.fields);
}

/** A write that replaces the whole document at path. */
function fsSet_(path, obj) {
  var f = {};
  for (var k in obj) if (obj.hasOwnProperty(k)) f[k] = fsVal_(obj[k]);
  return { update: { name: fsName_(serviceAccount_(), path), fields: f } };
}

/** Apply writes in one go: all of them land, or none. */
function fsCommit_(writes) {
  if (!writes.length) return;
  var r = fsCall_('post', fsBase_(serviceAccount_()) + ':commit', { writes: writes });
  if (r.code >= 300) throw new Error('Firestore said ' + r.code + ': ' + JSON.stringify(r.data).slice(0, 300) + fsHint_(r));
}

/** The ids already in a collection, so a second run skips them. */
function fsIds_(coll) {
  var base = fsBase_(serviceAccount_()) + '/' + coll + '?pageSize=300&mask.fieldPaths=status';
  var seen = {}, token = '';
  do {
    var r = fsCall_('get', base + (token ? '&pageToken=' + encodeURIComponent(token) : ''));
    if (r.code >= 300) throw new Error('Firestore said ' + r.code + ': ' + JSON.stringify(r.data).slice(0, 300) + fsHint_(r));
    (r.data.documents || []).forEach(function (d) { seen[d.name.split('/').pop()] = true; });
    token = r.data.nextPageToken || '';
  } while (token);
  return seen;
}

function fsHint_(r) {
  var t = JSON.stringify(r.data);
  if (r.code === 404 || /does not exist|NOT_FOUND/.test(t)) return ' — has the Firestore database been created in the Firebase console?';
  if (r.code === 403) return ' — the service account cannot reach Firestore; use the key from Project settings → Service accounts';
  return '';
}

/* ── who is asking ─────────────────────────────────────────────────────
   The alert settings are for staff only. The page sends its Firebase
   sign-in token; Google says whose it is, and the staff list in Firestore
   says whether they are allowed. The answer is kept for ten minutes. */
function staffEmail_(idToken) {
  idToken = String(idToken || '');
  if (idToken.length < 100) return '';
  var cache = CacheService.getScriptCache();
  var key = 'who' + Utilities.base64EncodeWebSafe(
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, idToken)).slice(0, 40);
  var hit = cache.get(key);
  if (hit) return hit;

  var res = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + FIREBASE_API_KEY, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    payload: JSON.stringify({ idToken: idToken })
  });
  var d = {};
  try { d = JSON.parse(res.getContentText()); } catch (ignore) {}
  var u = d.users && d.users[0];
  if (!u || !u.email || !u.emailVerified) return '';

  var email = String(u.email).toLowerCase();
  var staff = fsGet_('config/staff') || {};
  var all = (staff.admins || []).concat(staff.it || []).map(function (x) { return String(x).toLowerCase(); });
  if (all.indexOf(email) === -1) return '';
  cache.put(key, email, 600);
  return email;
}

/* ── ring the phones about a new job ───────────────────────────────────
   Anyone may ask, but the job is read back from Firestore and must be
   brand new, so this cannot be used to send a made-up alert, and each job
   rings once. */
function notifyJob_(id) {
  id = String(id || '');
  if (!/^[\w-]{4,80}$/.test(id)) return { ok: false, error: 'Bad id' };
  var cache = CacheService.getScriptCache();
  if (cache.get('rang' + id)) return { ok: true, already: true };
  var j = fsGet_('jobs/' + id);
  if (!j) { console.log('notifyJob %s: job not found', id); return { ok: false, error: 'Not found' }; }
  var age = Date.now() - Date.parse(String(j.createdAt).replace(/(\.\d{3})\d+/, '$1'));
  if (!(age > -120000 && age < 15 * 60000)) {
    console.log('notifyJob %s: not new (age %s ms, createdAt %s)', id, age, j.createdAt);
    return { ok: true, skipped: 'not new' };
  }
  cache.put('rang' + id, '1', 21600);
  var res = notifyNew_({ id: id, ticket: j.ticket, name: j.name, department: j.department, priority: j.priority, request: j.request });
  // shows under Executions in the Apps Script editor
  console.log('notifyJob %s (%s): %s', id, j.ticket, JSON.stringify(res));
  return res;
}

/* ── the move from the sheet ───────────────────────────────────────────
   Run migrateToFirestore() from the editor (choose it in the toolbar, then
   Run). It copies every row of the Log Book tab, with its signature, photo
   and the whole pause/resume history, into Firestore. Jobs already there are
   skipped, so it is safe to run again — for instance to pick up a request
   filed on the old app while the switch was being made. It also sets up the
   first admin (FIRST_ADMIN, above), copies the logo and name, and makes sure
   today's ticket numbers carry on from the sheet's. */
function migrateToFirestore() {
  var sa = serviceAccount_();
  if (!sa) throw new Error('Add the Firebase key under Project Settings → Script properties as ' + FCM_KEY_PROP + ' first');

  // 1. the staff list, so someone can sign in
  var staff = fsGet_('config/staff');
  if (!staff) {
    var first = String(FIRST_ADMIN || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+$/.test(first)) {
      throw new Error('Type your Google email into FIRST_ADMIN near the top of this file, save, and run again.');
    }
    fsCommit_([fsSet_('config/staff', { admins: [first], it: [] })]);
    Logger.log('Staff list created: %s is the first admin', first);
  } else {
    Logger.log('Staff list already there: %s admin(s)', (staff.admins || []).length);
  }

  // 2. the logo and name
  if (!fsGet_('config/settings')) {
    var st = settings_().settings;
    fsCommit_([fsSet_('config/settings', {
      logo: st.logo || '', appName: st.appName || '', logoPos: st.logoPos === 'center' ? 'center' : 'left'
    })]);
    Logger.log('Appearance copied');
  }

  // 3. the jobs
  var have = fsIds_('jobs');
  var s = sheet_();
  var last = s.getLastRow();
  var values = last >= 2 ? s.getRange(2, 1, last - 1, HEADERS.length).getValues() : [];
  var writes = [], copied = 0, skipped = 0, today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyyMMdd'), todayMax = 0;

  for (var i = 0; i < values.length; i++) {
    var r = values[i];
    var id = String(r[0] || '').trim();
    if (!id) continue;
    var ticket = String(r[1] || '');
    var m = /^LOG-(\d{8})-(\d+)$/.exec(ticket);
    if (m && m[1] === today) todayMax = Math.max(todayMax, Number(m[2]));
    if (have[id]) { skipped++; continue; }

    var created = safeDate_(r[13]);
    var sig = String(r[15] || ''), photo = String(r[16] || '');
    var job = {
      ticket: ticket, date: fmtDate_(r[2]), time: fmtTime_(r[3]),
      name: String(r[4] || ''), department: String(r[5] || ''), category: String(r[6] || ''),
      priority: String(r[7] || 'Medium'), request: String(r[8] || ''), status: String(r[9] || 'Open'),
      hasSignature: !!(r[10] || sig), hasPhoto: !!(r[11] || photo),
      device: String(r[12] || ''), created: created.toISOString(), createdAt: created,
      timeOut: fmtTime_(r[17]), timeReturned: fmtTime_(r[18]), duration: String(r[19] || ''),
      startedAt: iso_(r[20]), finishedAt: iso_(r[21]), resolution: String(r[22] || ''),
      pausedAt: iso_(r[23]), heldMs: Number(r[24] || 0),
      holds: holds_(r[25]).map(function (h) { return { p: h[0] || '', r: h[1] || '', f: h[2] || '' }; })
    };
    writes.push(fsSet_('jobs/' + id, job));
    if (sig || photo) writes.push(fsSet_('media/' + id, { signature: sig, photo: photo, createdAt: created }));
    copied++;

    if (writes.length >= 20) { fsCommit_(writes); writes = []; }
  }
  fsCommit_(writes);

  // 4. today's ticket numbers carry on where the sheet left off
  if (todayMax) {
    var c = fsGet_('counters/' + today);
    if (!c || Number(c.n || 0) < todayMax) fsCommit_([fsSet_('counters/' + today, { n: todayMax })]);
  }

  Logger.log('Done: %s job(s) copied, %s already in Firestore. The sheet itself is untouched.', copied, skipped);
}

/* ── helpers ───────────────────────────────────────────────────────── */

/**
 * The bound spreadsheet. Using getActive() (rather than openById) is what
 * limits this script to the spreadsheets.currentonly scope — so it can
 * never touch any other file of yours.
 */
function sheet_() {
  var ss = SpreadsheetApp.getActive();
  if (!ss) throw new Error('Open this script from the sheet: Extensions → Apps Script');

  var s = ss.getSheetByName(TAB_NAME) || ss.insertSheet(TAB_NAME);

  // Make sure the grid is wide enough before writing to the last column.
  if (s.getMaxColumns() < HEADERS.length) {
    s.insertColumnsAfter(s.getMaxColumns(), HEADERS.length - s.getMaxColumns());
  }

  // Write the header row on a new sheet, and extend it on an existing one
  // when a column has been added since it was created.
  var head = s.getLastRow() ? s.getRange(1, 1, 1, HEADERS.length).getValues()[0] : [];
  if (head[0] !== HEADERS[0] || head[HEADERS.length - 1] !== HEADERS[HEADERS.length - 1]) {
    s.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS])
      .setFontWeight('bold').setBackground('#0e1424').setFontColor('#e7eefc');
    s.setFrozenRows(1);
    s.setColumnWidth(9, 340);                          // Request
    s.setColumnWidth(COL_SIGNATURE, 190);
    s.setColumnWidth(COL_PHOTO, 190);
    s.hideColumns(COL_SIG_DATA, 2);                    // machine-readable, not for humans
    s.hideColumns(COL_STARTED, 2);                     // exact stamps; the sheet shows HH:mm
  }
  return s;
}

function findRow_(s, id) {
  var last = s.getLastRow();
  if (last < 2) return 0;
  var ids = s.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(id)) return i + 2;
  return 0;
}

function toRow_(entry, existing) {
  existing = existing || [];
  return [
    entry.id,
    entry.ticket || '',
    entry.date || '',
    entry.time || '',
    entry.name || '',
    entry.department || '',
    entry.category || '',
    entry.priority || '',
    entry.request || '',
    entry.status || 'Open',
    entry.signature ? 'signed' : (existing[10] || ''),
    entry.photo     ? 'photo'  : (existing[11] || ''),
    entry.device || '',
    safeDate_(entry.created),
    new Date(),
    entry.signature && entry.signature.length <= CELL_LIMIT ? entry.signature : (existing[15] || ''),
    entry.photo     && entry.photo.length     <= CELL_LIMIT ? entry.photo     : (existing[16] || ''),
    entry.timeOut      || existing[17] || '',
    entry.timeReturned || existing[18] || '',
    entry.duration     || existing[19] || '',
    entry.startedAt    || existing[20] || '',
    entry.finishedAt   || existing[21] || '',
    entry.resolution != null ? entry.resolution : (existing[22] || ''),
    entry.pausedAt != null ? entry.pausedAt : (existing[23] || ''),
    entry.heldMs    != null ? entry.heldMs    : (existing[24] || 0),
    existing[25] || ''                       // the hold log is written only by pause/resume/finish
  ];
}

/**
 * Drop the signature (and photo) into the row as pictures.
 * insertImage takes the bytes directly, so no Drive permission is needed.
 * Any failure here is swallowed: a missing picture must never cost you the row.
 */
function attach_(s, row, entry) {
  if (!IMAGES) return;
  placeImage_(s, row, COL_SIGNATURE, entry.signature, 150, 56);
  placeImage_(s, row, COL_PHOTO,     entry.photo,     150, 110);
}

function placeImage_(s, row, col, dataUrl, w, h) {
  if (!dataUrl) return;
  try {
    var m = /^data:([^;]+);base64,(.*)$/.exec(dataUrl);
    if (!m) return;
    var blob = Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], 'attachment');
    s.setRowHeight(row, Math.max(s.getRowHeight(row), h + 10));
    s.insertImage(blob, col, row, 4, 4).setWidth(w).setHeight(h);
  } catch (err) {
    s.getRange(row, col).setNote('Image could not be embedded: ' + err);
  }
}

/** A usable Date: the value if it parses, otherwise now. */
function safeDate_(v) {
  var d = v ? new Date(v) : null;
  return (d && !isNaN(d.getTime())) ? d : new Date();
}

/** An ISO string, or '' for anything that is not a real date. */
function iso_(v) {
  if (!v) return '';
  var d = (v instanceof Date) ? v : new Date(v);
  return isNaN(d.getTime()) ? '' : d.toISOString();
}

function fmtDate_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return String(v || '');
}

function fmtTime_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'HH:mm');
  return String(v || '');
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/* Run this once from the editor to approve both scopes, then deploy. Once
   FCM_SERVICE_ACCOUNT is in Script properties, run it again: it signs in to
   Firebase, so a bad key shows up here rather than on the admin's phone. */
function setup() {
  var s = sheet_();
  Logger.log('Ready: %s / %s', s.getParent().getName(), s.getName());
  var sa = serviceAccount_();
  if (!sa) {
    Logger.log('Firebase: not set up yet — add %s under Project Settings → Script properties', FCM_KEY_PROP);
    UrlFetchApp.fetch('https://oauth2.googleapis.com/token', { muteHttpExceptions: true });   // asks for the permission now
    return;
  }
  CacheService.getScriptCache().remove('gAccess');
  fcmAccess_(sa);
  Logger.log('Firebase ready: project %s · %s phone(s) registered', sa.project_id, tokens_().length);
  var staff = fsGet_('config/staff');
  Logger.log(staff ? 'Firestore ready: ' + (staff.admins || []).length + ' admin(s), ' + (staff.it || []).length + ' IT staff'
                   : 'Firestore reachable, but there is no staff list yet — run migrateToFirestore()');
}
