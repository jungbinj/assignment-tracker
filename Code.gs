/**
 * Assignments: one master list for every class.
 * Reads your private Canvas calendar feed every hour, stores everything in
 * this spreadsheet, and serves a small web page to view and manage it.
 *
 * @OnlyCurrentDoc  (limits spreadsheet access to this one file)
 */

const TZ = 'America/Detroit';
const SHEET = 'Assignments';
const COLS = ['id', 'source', 'kind', 'course', 'title', 'due', 'allDay', 'link', 'done', 'gone', 'hidden'];
const FLAGS = ['allDay', 'done', 'gone', 'hidden'];
const DAY = 86400000;
const FEED_LIMIT = 1000; // Canvas stops at 1,000 items

/* ---------- Web page ---------- */

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Assignments')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function getState() {
  const p = PropertiesService.getScriptProperties();
  const rows = load_();
  return {
    items: rows.filter(function (r) { return !r.hidden; }),
    hiddenCount: rows.filter(function (r) { return r.hidden; }).length,
    hasFeed: !!p.getProperty('FEED_URL'), // the link itself never goes to the page
    lastSync: p.getProperty('LAST_SYNC') || '',
    lastError: p.getProperty('LAST_ERROR') || '',
    digest: p.getProperty('DIGEST') === 'on'
  };
}

function setFeed(input) {
  const url = String(input || '').trim().replace(/^webcal:/i, 'https:');
  if (!/^https:\/\/[^\/\s]+\/feeds\/calendars\/\S+$/i.test(url)) {
    throw new Error('That does not look like a Canvas feed link. It should contain /feeds/calendars/ and end in .ics');
  }
  const events = fetchFeed_(url); // throws before anything is saved
  PropertiesService.getScriptProperties().setProperty('FEED_URL', url);
  store_(events);
  resetTrigger_('sync', function (t) { return t.everyHours(1); });
  return getState();
}

function setDone(ids, done) {
  change_(function (rows) {
    rows.forEach(function (r) { if (ids.indexOf(r.id) >= 0) r.done = !!done; });
    return rows;
  });
  return true;
}

function addItems(list) {
  const fresh = list.map(function (x) {
    return Object.assign(manual_(x), { id: 'm-' + Utilities.getUuid() });
  });
  change_(function (rows) { return rows.concat(fresh); });
  return getState();
}

function updateItem(id, x) {
  const next = manual_(x);
  change_(function (rows) {
    rows.forEach(function (r) {
      if (r.id === id && r.source === 'manual') {
        ['course', 'title', 'due', 'link'].forEach(function (k) { r[k] = next[k]; });
      }
    });
    return rows;
  });
  return getState();
}

/** Your own items are deleted. Canvas items are hidden so the next sync does not bring them back. */
function removeItem(id) {
  change_(function (rows) {
    return rows.filter(function (r) {
      if (r.id !== id) return true;
      if (r.source === 'manual') return false;
      r.hidden = true;
      return true;
    });
  });
  return getState();
}

function restoreHidden() {
  change_(function (rows) {
    rows.forEach(function (r) { r.hidden = false; });
    return rows;
  });
  return getState();
}

function setDigest(on) {
  PropertiesService.getScriptProperties().setProperty('DIGEST', on ? 'on' : 'off');
  resetTrigger_('dailyDigest', on ? function (t) { return t.everyDays(1).atHour(7).inTimezone(TZ); } : null);
  return getState();
}

/* ---------- Scheduled jobs ---------- */

function sync() {
  const p = PropertiesService.getScriptProperties();
  const url = p.getProperty('FEED_URL');
  if (url) {
    try {
      store_(fetchFeed_(url));
    } catch (e) {
      p.setProperty('LAST_ERROR', String(e.message || e).split(url).join('the feed'));
    }
  }
  return getState();
}

function dailyDigest() {
  const now = Date.now();
  const open = load_().filter(function (r) {
    const t = Date.parse(r.due);
    return !r.done && !r.hidden && !r.gone && r.kind === 'assignment' && t > now - 7 * DAY && t < now + 3 * DAY;
  }).sort(function (a, b) { return Date.parse(a.due) - Date.parse(b.due); });
  if (!open.length) return;
  const lines = open.map(function (r) {
    const d = new Date(r.due);
    return (d.getTime() < now ? 'OVERDUE  ' : '') + Utilities.formatDate(d, TZ, 'EEE MMM d, h:mm a') +
      '  |  ' + r.course + '  |  ' + r.title;
  });
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(),
    'Assignments: ' + open.length + ' due soon or overdue', lines.join('\n'));
}

/* ---------- Canvas feed ---------- */

function fetchFeed_(url) {
  const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  const code = res.getResponseCode();
  const text = res.getContentText('UTF-8');
  if (code !== 200 || text.indexOf('BEGIN:VCALENDAR') < 0) {
    throw new Error('Canvas did not return a calendar (code ' + code + '). The feed link may have changed.');
  }
  return parseFeed_(text);
}

function store_(events) {
  change_(function (rows) { return merge_(rows, events, Date.now()); });
  const p = PropertiesService.getScriptProperties();
  p.setProperty('LAST_SYNC', new Date().toISOString());
  p.deleteProperty('LAST_ERROR');
}

function parseFeed_(text) {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const out = [];
  let ev = null;
  lines.forEach(function (line) {
    if (line === 'BEGIN:VEVENT') { ev = {}; return; }
    if (line === 'END:VEVENT') {
      const item = ev && toItem_(ev);
      if (item) out.push(item);
      ev = null;
      return;
    }
    if (!ev) return;
    const m = line.match(/^([A-Z-]+)((?:;[^:]*)?):(.*)$/);
    if (m) ev[m[1]] = { params: m[2], value: m[3] };
  });
  return out;
}

function toItem_(ev) {
  if (!ev.UID || !ev.DTSTART) return null;
  const kind = /assignment|quiz/i.test(ev.UID.value) ? 'assignment' : 'event';
  const raw = ev.DTSTART.value;
  const d = raw.match(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z?))?$/);
  if (!d) return null;
  const allDay = !d[4];
  let due;
  if (d[7]) {
    due = new Date(Date.UTC(+d[1], d[2] - 1, +d[3], +d[4], +d[5], +d[6]));
  } else {
    // Canvas sends a bare date when something is due at 11:59 PM
    due = local_(d[1] + '-' + d[2] + '-' + d[3], allDay ? '23:59' : d[4] + ':' + d[5]);
  }
  let title = unescape_(ev.SUMMARY ? ev.SUMMARY.value : 'Untitled').trim();
  let course = 'Other';
  const b = title.match(/^(.*?)\s*\[([^\[\]]+)\]$/);
  if (b) { title = b[1] || 'Untitled'; course = shortCourse_(b[2]); }
  return {
    id: ev.UID.value, source: 'canvas', kind: kind, course: course, title: title,
    due: due.toISOString(), allDay: allDay, link: ev.URL ? ev.URL.value.trim() : '',
    done: false, gone: false, hidden: false
  };
}

/** "MATH 116 001 WN 2027" becomes "MATH 116" */
function shortCourse_(name) {
  const m = name.trim().match(/^([A-Z]{2,10})\s*(\d{3}(?:\/\d{3})?)\b/);
  return m ? m[1] + ' ' + m[2] : name.trim();
}

function unescape_(s) {
  return s.replace(/\\([nN,;\\])/g, function (_, c) { return c.toLowerCase() === 'n' ? ' ' : c; });
}

/** Adds new items and updates changed ones, keeping your done and hidden marks. */
function merge_(rows, events, now) {
  const byId = {};
  rows.forEach(function (r) { byId[r.id] = r; });
  const seen = {};
  events.forEach(function (e) {
    seen[e.id] = true;
    const old = byId[e.id];
    if (!old) { rows.push(e); byId[e.id] = e; return; }
    ['kind', 'course', 'title', 'due', 'allDay', 'link'].forEach(function (k) { old[k] = e[k]; });
    old.gone = false;
  });
  // Past items leave the feed naturally. An upcoming one that vanishes was removed or lost its date.
  if (events.length && events.length < FEED_LIMIT) {
    rows.forEach(function (r) {
      const t = Date.parse(r.due);
      if (r.source === 'canvas' && !seen[r.id] && t > now && t < now + 360 * DAY) r.gone = true;
    });
  }
  return rows;
}

/* ---------- Storage ---------- */

function manual_(x) {
  const title = String(x.title || '').trim();
  if (!title) throw new Error('Give the assignment a name.');
  const link = String(x.link || '').trim();
  if (link && !/^https?:\/\//i.test(link)) throw new Error('Links must start with http:// or https://');
  return {
    id: '', source: 'manual', kind: 'assignment', course: String(x.course || '').trim() || 'Other', title: title,
    due: local_(x.date, x.time || '23:59').toISOString(), allDay: false, link: link,
    done: false, gone: false, hidden: false
  };
}

function local_(date, time) {
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || !/^\d\d:\d\d$/.test(time)) throw new Error('Check the date and time.');
  return Utilities.parseDate(date + ' ' + time, TZ, 'yyyy-MM-dd HH:mm');
}

function sheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName(SHEET) || ss.insertSheet(SHEET);
}

function load_() {
  const sh = sheet_();
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, COLS.length).getValues().filter(function (v) { return v[0]; }).map(function (v) {
    const r = {};
    COLS.forEach(function (c, i) {
      r[c] = FLAGS.indexOf(c) >= 0 ? String(v[i]).toUpperCase() === 'TRUE'
        : v[i] instanceof Date ? v[i].toISOString() : String(v[i]).trim();
    });
    return r;
  });
}

function save_(rows) {
  const sh = sheet_();
  const before = sh.getLastRow();
  const table = [COLS].concat(rows.map(function (r) {
    return COLS.map(function (c) {
      const s = String(r[c]);
      return /^[=+\-']/.test(s) ? ' ' + s : s; // keep Sheets from reading a title as a formula
    });
  }));
  sh.getRange(1, 1, table.length, COLS.length).setNumberFormat('@').setValues(table);
  if (before > table.length) {
    sh.getRange(table.length + 1, 1, before - table.length, COLS.length).clearContent();
  }
}

/** Runs one change at a time so a sync and a click cannot overwrite each other. */
function change_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    save_(fn(load_()));
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}

function resetTrigger_(name, schedule) {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === name) ScriptApp.deleteTrigger(t);
  });
  if (schedule) schedule(ScriptApp.newTrigger(name).timeBased()).create();
}
