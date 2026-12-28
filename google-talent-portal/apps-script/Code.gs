// Built from source/src by tools/build.js. Edit the source files, not this file.
// shared: rules used by both the server (Code.gs) and the page (Index.html).
// The build copies this file into both. Keep it pure: no Google services, no DOM.

var ROLE_NAMES = { super: 'Super admin', admin: 'Admin', trainer: 'Trainer', user: 'Learner' };
var EDUCATION = ['School', 'Graduate', 'Post Graduate'];

// Days between two yyyy-MM-dd dates (b - a).
function daysBetween(a, b) {
  if (!a || !b) return 0;
  var pa = String(a).split('-'), pb = String(b).split('-');
  return Math.round((Date.UTC(+pb[0], +pb[1] - 1, +pb[2]) - Date.UTC(+pa[0], +pa[1] - 1, +pa[2])) / 864e5);
}
function addDays(d, n) {
  var p = String(d).split('-'), t = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]) + n * 864e5);
  return t.getUTCFullYear() + '-' + ('0' + (t.getUTCMonth() + 1)).slice(-2) + '-' + ('0' + t.getUTCDate()).slice(-2);
}

// One place that decides what an assignment's status means.
// a: { status, dueDate, attempts, bestPct } ; quiz: { attempts (allowed) } ; today: yyyy-MM-dd
function progressOf(a, allowed, today) {
  var tries = Number(a.attempts || 0), max = Number(allowed || 1);
  if (a.status === 'completed') return { key: 'completed', label: 'Completed', done: true };
  var overdue = !!a.dueDate && a.dueDate < today;
  if (tries >= max) return { key: 'not_passed', label: 'Not passed', done: true };
  if (overdue) return { key: 'overdue', label: 'Overdue', done: false };
  if (tries > 0) return { key: 'retry', label: 'Try again', done: false };
  return { key: 'not_started', label: 'Not started', done: false };
}

// Should a reminder go out today? Every `every` days after assignment or the last reminder.
function reminderDue(a, today, every) {
  if (a.status === 'completed' || !a.dueDate) return false;
  var since = a.lastReminder || a.assignedOn;
  return daysBetween(since, today) >= (every || 3);
}

function percent(score, total) { return total ? Math.round(score * 1000 / total) / 10 : 0; }

// Skill Passport: talent management and quiz portal.
// Server code for Google Apps Script. A private Google Sheet in the owner's Drive is the database.
// Only doGet, api and the owner functions in Seed.js have names without a trailing underscore,
// because every such top-level function can be called by any visitor.

// ---------------------------------------------------------------- core
var APP = {
  name: 'Skill Passport', slug: 'skill-passport', sessionHours: 12, rememberDays: 14,
  freezeAfter: 5, freezeMin: 15, tempPasswordDays: 7, reminderEveryDays: 3, keepBackups: 60
};
// Columns ending in Enc hold encrypted JSON. Readable columns are ids, roles, status, dates,
// scores and quiz content, which the server needs to filter and count without decrypting.
var SCHEMA = {
  Orgs: ['id', 'status', 'createdOn', 'test', 'dataEnc'],
  Users: ['id', 'orgId', 'role', 'status', 'loginIx', 'phoneIx', 'createdOn', 'lastActive', 'pw', 'test', 'profileEnc'],
  Sessions: ['id', 'userId', 'expires', 'createdAt'],
  Quizzes: ['id', 'orgId', 'status', 'createdOn', 'createdBy', 'test', 'title', 'passPct', 'timeLimit', 'attempts', 'count', 'description'],
  Questions: ['id', 'quizId', 'orgId', 'n', 'text', 'a', 'b', 'c', 'd', 'correct'],
  Batches: ['id', 'orgId', 'createdOn', 'test', 'trainerIds', 'memberIds', 'name'],
  Assignments: ['id', 'orgId', 'quizId', 'userId', 'trainerId', 'batchId', 'assignedOn', 'dueDate', 'status', 'bestPct', 'attempts', 'completedOn', 'lastReminder', 'followUp', 'test', 'noteEnc'],
  Attempts: ['id', 'orgId', 'assignmentId', 'userId', 'quizId', 'startedAt', 'submittedAt', 'score', 'total', 'pct', 'answers'],
  Shortlists: ['id', 'orgId', 'createdOn', 'createdBy', 'test', 'dataEnc'],
  ProfileRequests: ['id', 'orgId', 'userId', 'role', 'status', 'createdOn', 'decidedOn', 'decidedBy', 'test', 'dataEnc'],
  Backups: ['id', 'at', 'kind', 'fileId', 'name'],
  Audit: ['at', 'orgId', 'actorId', 'action', 'target', 'detail']
};
var MEMO_ = {};
function reset_() { MEMO_ = { t: {} }; }
function fail_(msg, code) { var e = new Error(msg); e.safe = true; e.code = code || 'BAD_INPUT'; return e; }

function doGet(e) {
  reset_();
  var page = HtmlService.createHtmlOutputFromFile('Index').getContent()
    .replace('/*__THEMES__*/[]', function () { return JSON.stringify(validThemes_()).replace(/</g, '\\u003c'); })
    .replace('/*__CONFIG__*/{}', function () { return JSON.stringify(publicConfig_(e && e.parameter && e.parameter.page)).replace(/</g, '\\u003c'); });
  return HtmlService.createHtmlOutput(page).setTitle(APP.name)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}
// Three sign-in pages: learners and trainers on the main page, admins on ?page=admin, the super admin on ?page=super.
var PORTALS_ = { user: ['user', 'trainer'], admin: ['admin'], super: ['super'] };
function portal_(v) { return Object.prototype.hasOwnProperty.call(PORTALS_, String(v)) ? String(v) : 'user'; }
function publicConfig_(page) {
  var env = PropertiesService.getScriptProperties().getProperty('ENV') || 'test', url = '';
  try { url = ScriptApp.getService().getUrl() || ''; } catch (x) { url = ''; }
  return { name: APP.name, env: env, tz: tz_(), page: portal_(page), url: url };
}

function api(action, body, token) {
  reset_();
  try {
    var route = Object.prototype.hasOwnProperty.call(ROUTES_, String(action)) ? ROUTES_[action] : null;
    if (!route) throw fail_('That action does not exist.', 'NOT_FOUND');
    if (body && String(body).length > (route.max || 20000)) throw fail_('That is too much data in one go.');
    var input = body ? JSON.parse(body) : {};
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail_('That request was not readable.');
    var run = function () {
      var me = null;
      if (!route.open) {
        me = session_(token);
        if (route.roles && route.roles.indexOf(me.role) < 0) { audit_(me.orgId, me.id, 'denied', action); throw fail_('Your account does not have access to that.', 'FORBIDDEN'); }
        if (me.profile.mustChange && !route.always) throw fail_('Choose your own password first.', 'MUST_CHANGE');
        if (route.write || route.slow) limit_('w.' + me.id, 120, 60);
      }
      return route.fn(input, me, token);
    };
    return JSON.stringify({ ok: true, data: (route.write ? locked_(run) : run()) || {} });
  } catch (e) {
    if (e && e.safe) return JSON.stringify({ ok: false, code: e.code, error: e.message });
    console.error(action + ': ' + (e && e.stack || e)); // details stay in the owner's log
    return JSON.stringify({ ok: false, code: 'SERVER', error: 'Something went wrong on our side. Your change was not saved. Try again.' });
  }
}

// ---- bytes and encryption. Apps Script has no TextEncoder or secure byte generator. ----
var B64_ = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
function utf8_(s) { s = unescape(encodeURIComponent(s)); var b = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; }
function text_(b) { var s = ''; for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return decodeURIComponent(escape(s)); }
function b64_(b) {
  var o = '';
  for (var i = 0; i < b.length; i += 3) {
    var n = b[i] << 16 | (b[i + 1] || 0) << 8 | (b[i + 2] || 0);
    o += B64_[n >> 18] + B64_[n >> 12 & 63] + (i + 1 < b.length ? B64_[n >> 6 & 63] : '') + (i + 2 < b.length ? B64_[n & 63] : '');
  }
  return o;
}
function unb64_(s) {
  var out = new Uint8Array(Math.floor(s.length * 3 / 4)), n = 0, bits = 0, j = 0;
  for (var i = 0; i < s.length; i++) { n = n << 6 | B64_.indexOf(s[i]); bits += 6; if (bits >= 8) { bits -= 8; out[j++] = n >> bits & 255; } }
  return out;
}
function random_(len) { var s = ''; for (var i = 0; i < 4; i++) s += Utilities.getUuid(); return Noble.sha256(utf8_(s)).slice(0, len); } // up to 32 bytes
function id_(prefix) { return prefix + b64_(random_(12)); }
function key_(use) { // one key per purpose, all derived from MASTER_KEY
  MEMO_.k = MEMO_.k || {}; if (MEMO_.k[use]) return MEMO_.k[use];
  var m = PropertiesService.getScriptProperties().getProperty('MASTER_KEY'); if (!m) throw new Error('MASTER_KEY is missing.');
  return MEMO_.k[use] = Noble.hkdf(Noble.sha256, unb64_(m), undefined, utf8_(APP.slug + '/v1/' + use), 32);
}
// `where` is the row's address, such as 'Users|' + id. It stops a value being pasted into another row.
function seal_(obj, where) { var n = random_(24); return 'v1.' + b64_(n) + '.' + b64_(Noble.xchacha20poly1305(key_('data'), n, utf8_(where)).encrypt(utf8_(JSON.stringify(obj)))); }
function open_(s, where) { var p = String(s).split('.'); return JSON.parse(text_(Noble.xchacha20poly1305(key_('data'), unb64_(p[1]), utf8_(where)).decrypt(unb64_(p[2])))); }

// ---- Sheet storage ----
function locked_(fn) {
  if (MEMO_.locked) return fn();
  var lock = LockService.getScriptLock(); if (!lock.tryLock(20000)) throw fail_('Lots of people are saving right now. Try again in a moment.', 'BUSY');
  var keep = MEMO_.k; reset_(); MEMO_.k = keep; MEMO_.locked = true;
  try { return fn(); } finally { SpreadsheetApp.flush(); lock.releaseLock(); MEMO_.locked = false; MEMO_.t = {}; }
}
function sheet_(name) {
  MEMO_.ss = MEMO_.ss || SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
  var sh = MEMO_.ss.getSheetByName(name); if (!sh) throw new Error('The ' + name + ' tab is missing. The owner should run setup again after updating the app.');
  return sh;
}
function cell_(v) { if (Object.prototype.toString.call(v) === '[object Date]') return Utilities.formatDate(v, 'Etc/UTC', 'yyyy-MM-dd'); return String(v === null || v === undefined ? '' : v); }
function put_(v) { v = cell_(v); return /^[=+\-@']/.test(v) ? "'" + v : v; } // never let text become a formula
function line_(name, o) { return SCHEMA[name].map(function (c) { return put_(o[c]); }); }
function rows_(name) { // whole tab in one read, kept for this request
  if (MEMO_.t[name]) return MEMO_.t[name];
  var sh = sheet_(name), n = sh.getLastRow() - 1, cols = SCHEMA[name];
  return MEMO_.t[name] = n < 1 ? [] : sh.getRange(2, 1, n, cols.length).getValues().map(function (r, i) { var o = { _row: i + 2 }; cols.forEach(function (c, j) { o[c] = cell_(r[j]); }); return o; }).filter(function (o) { return o[cols[0]] !== ''; });
}
function find_(name, test) { return rows_(name).filter(test)[0] || null; }
function insert_(name, list) {
  list = [].concat(list); if (!list.length) return;
  locked_(function () {
    var sh = sheet_(name);
    sh.getRange(sh.getLastRow() + 1, 1, list.length, SCHEMA[name].length).setNumberFormat('@').setValues(list.map(function (o) { return line_(name, o); }));
    delete MEMO_.t[name];
  });
}
function patch_(name, id, changes) {
  locked_(function () {
    var row = find_(name, function (r) { return r.id === id; }); if (!row) return;
    Object.keys(changes).forEach(function (k) { row[k] = cell_(changes[k]); });
    sheet_(name).getRange(row._row, 1, 1, SCHEMA[name].length).setValues([line_(name, row)]);
  });
}
function patchMany_(name, changesById) { // one write for many rows: rewrites the rows between the first and last changed
  locked_(function () {
    var all = rows_(name), w = SCHEMA[name].length, lo = Infinity, hi = -1;
    all.forEach(function (r) { var c = changesById[r.id]; if (!c) return; Object.keys(c).forEach(function (k) { r[k] = cell_(c[k]); }); lo = Math.min(lo, r._row); hi = Math.max(hi, r._row); });
    if (hi < 0) return;
    var block = all.filter(function (r) { return r._row >= lo && r._row <= hi; });
    if (block.length !== hi - lo + 1) { block.forEach(function (r) { sheet_(name).getRange(r._row, 1, 1, w).setValues([line_(name, r)]); }); return; }
    sheet_(name).getRange(lo, 1, block.length, w).setValues(block.map(function (o) { return line_(name, o); }));
  });
}
function remove_(name, test) { // rewrites the tab once instead of deleting row by row
  locked_(function () {
    var sh = sheet_(name), w = SCHEMA[name].length, n = sh.getLastRow() - 1;
    var all = rows_(name), keep = all.filter(function (r) { return !test(r); }); if (keep.length === all.length && n === all.length) return;
    if (keep.length) sh.getRange(2, 1, keep.length, w).setValues(keep.map(function (o) { return line_(name, o); }));
    if (n > keep.length) sh.getRange(2 + keep.length, 1, n - keep.length, w).clearContent();
    delete MEMO_.t[name];
  });
}
function audit_(orgId, actor, action, target, detail) { insert_('Audit', { at: new Date().toISOString(), orgId: orgId || '-', actorId: actor || '-', action: action, target: target || '', detail: String(detail || '').slice(0, 120) }); }

// ---------------------------------------------------------------- accounts
function mac_(use, s) { return 'm_' + b64_(Noble.hmac(Noble.sha256, key_(use), utf8_(s))); }
function same_(a, b) { if (a.length !== b.length) return false; var d = 0; for (var i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
function hashPw_(pw, salt, n, p) { // peppered scrypt; the cost is stored with the hash so it can change later
  salt = salt || b64_(random_(16)); n = n || 16384; p = p || Number(PropertiesService.getScriptProperties().getProperty('SCRYPT_P') || 5);
  return ['s1', n, p, salt, b64_(Noble.scrypt(utf8_(mac_('pepper', pw)), utf8_(salt), { N: n, r: 8, p: p, dkLen: 32 }))].join('$');
}
function checkPw_(pw, stored) { var x = String(stored).split('$'); return x.length === 5 && same_(hashPw_(pw, x[3], +x[1], +x[2]), stored); }
function dummy_() { return ['s1', 16384, Number(PropertiesService.getScriptProperties().getProperty('SCRYPT_P') || 5), 'AAAAAAAAAAAAAAAAAAAAAA', 'x'].join('$'); }
function limit_(name, max, seconds) { var c = CacheService.getScriptCache(), k = 'rl.' + name, n = Number(c.get(k) || 0); if (n >= max) throw fail_('Too many tries. Wait a little and try again.', 'SLOW_DOWN'); c.put(k, String(n + 1), seconds); }
function tokenId_(token) { return 's_' + b64_(Noble.sha256(utf8_(token))); }
function start_(userId, remember) { // only the token's hash is stored
  var token = b64_(random_(32)), ms = remember ? APP.rememberDays * 864e5 : APP.sessionHours * 36e5;
  insert_('Sessions', { id: tokenId_(token), userId: userId, expires: new Date(Date.now() + ms).toISOString(), createdAt: new Date().toISOString() });
  return token;
}
function session_(token) {
  if (typeof token !== 'string' || token.length !== 43) throw fail_('Please sign in.', 'SIGNED_OUT');
  var h = tokenId_(token), s = find_('Sessions', function (r) { return r.id === h; });
  if (!s || s.expires < new Date().toISOString()) throw fail_('Your session ended. Please sign in again.', 'SIGNED_OUT');
  var u = find_('Users', function (r) { return r.id === s.userId; });
  if (!u || u.status !== 'active') throw fail_('This account is not active.', 'SIGNED_OUT');
  if (u.role !== 'super') { var org = find_('Orgs', function (o) { return o.id === u.orgId; }); if (!org || org.status !== 'active') throw fail_('This organization is paused. Contact your administrator.', 'SIGNED_OUT'); }
  return { id: u.id, orgId: u.orgId, role: u.role, pw: u.pw, test: u.test, profile: profileOf_(u), sid: h };
}
function profileOf_(u) {
  MEMO_.p = MEMO_.p || {};
  if (!MEMO_.p[u.id]) MEMO_.p[u.id] = open_(u.profileEnc, 'Users|' + u.id);
  return MEMO_.p[u.id];
}
function loginKey_(s) {
  s = String(s || '').trim();
  if (s.indexOf('@') > 0) return { ix: mac_('email', s.toLowerCase()), col: 'loginIx' };
  var d = phoneDigits_(s); if (!d) return null;
  return { ix: mac_('phone', d), col: 'phoneIx' };
}
function phoneDigits_(s) { var d = String(s || '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : ''; }
function login_(i) {
  var key = loginKey_(i.id), probe = key ? key.ix : 'none', c = CacheService.getScriptCache(), k = 'lock.' + probe, n = Number(c.get(k) || 0);
  limit_('login', 300, 60); if (n >= APP.freezeAfter) throw fail_('Too many tries. Wait ' + APP.freezeMin + ' minutes, or ask your admin to reset your password.', 'SLOW_DOWN');
  c.put(k, String(n + 1), APP.freezeMin * 60); // counted before the slow check
  var row = key ? find_('Users', function (r) { return r[key.col] === key.ix; }) : null;
  var good = checkPw_(String(i.password || '').slice(0, 200), row && row.pw || dummy_());
  if (!row || !good || row.status !== 'active') { audit_(row && row.orgId, row && row.id, 'login failed'); throw fail_('That email or phone and password do not match.', 'NO_MATCH'); }
  var p = profileOf_(row);
  if (p.mustChange && p.tempSetOn && daysBetween(p.tempSetOn, today_()) > APP.tempPasswordDays) throw fail_('Your starting password has expired. Ask your admin for a new one.', 'EXPIRED');
  c.remove(k);
  var portal = portal_(i.portal); // each kind of account signs in on its own page; checked only after the password, so it reveals nothing to a guesser
  if (PORTALS_[portal].indexOf(row.role) < 0) {
    audit_(row.orgId, row.id, 'login on wrong page', portal);
    var where = row.role === 'admin' ? 'the admin sign-in page' : row.role === 'super' ? 'the super admin sign-in page' : 'the main sign-in page';
    throw fail_('This account signs in on ' + where + '.' + (row.role === 'user' || row.role === 'trainer' ? '' : ' Use the link you were given for it.'), 'WRONG_PAGE');
  }
  patch_('Users', row.id, { lastActive: new Date().toISOString() });
  audit_(row.orgId, row.id, 'login');
  return { token: start_(row.id, !!i.remember) };
}
var COMMON_ = ['password', 'password1', 'password12', 'password123', '1234567890', '0123456789', 'qwertyuiop', 'iloveyou12', 'welcome123', 'admin12345', 'abcdefghij', 'letmein123', 'india12345', 'skillpassport'];
function checkNewPw_(pw) {
  pw = String(pw || '');
  if (pw.length < 10) throw fail_('Use at least 10 characters.');
  if (pw.length > 200) throw fail_('That password is too long.');
  if (COMMON_.indexOf(pw.toLowerCase()) >= 0 || /^(.)\1+$/.test(pw)) throw fail_('That password is too easy to guess. Try a short sentence.');
  return pw;
}
function changePassword_(i, me, token) {
  if (!checkPw_(String(i.current || ''), me.pw)) throw fail_('Your current password is not right.');
  var pw = checkNewPw_(i.next); if (pw === i.current) throw fail_('Choose a password different from the one you have now.');
  var hash = hashPw_(pw);
  return locked_(function () {
    var u = find_('Users', function (r) { return r.id === me.id; }), p = profileOf_(u);
    delete p.mustChange; delete p.tempSetOn;
    patch_('Users', me.id, { pw: hash, profileEnc: seal_(p, 'Users|' + me.id) });
    remove_('Sessions', function (r) { return r.userId === me.id && r.id !== me.sid; }); // sign out other devices
    audit_(me.orgId, me.id, 'password changed');
    return {};
  });
}

// ---------------------------------------------------------------- helpers
function tz_() { return Session.getScriptTimeZone() || 'Asia/Kolkata'; }
function today_() { return Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd'); }
function dayOf_(iso) { return iso ? Utilities.formatDate(new Date(iso), tz_(), 'yyyy-MM-dd') : ''; }
function str_(v, max, label, required) {
  if (v === null || v === undefined) v = '';
  if (typeof v !== 'string' && typeof v !== 'number') throw fail_(label + ' is not valid.');
  v = String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim();
  if (required && !v) throw fail_(label + ' is required.');
  if (v.length > max) throw fail_(label + ' is too long (at most ' + max + ' characters).');
  return v;
}
function list_(v, maxItems, maxLen, label) {
  if (typeof v === 'string') v = v.split(/[,;\n]/);
  if (v === null || v === undefined || v === '') v = [];
  if (!Array.isArray(v)) throw fail_(label + ' is not valid.');
  var out = [];
  v.forEach(function (x) { x = str_(x, maxLen, label); if (x && out.indexOf(x) < 0) out.push(x); });
  if (out.length > maxItems) throw fail_('Too many ' + label.toLowerCase() + ' (at most ' + maxItems + ').');
  return out;
}
function date_(v, label, required) {
  v = str_(v, 10, label, required); if (!v) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v + 'T00:00:00Z'))) throw fail_(label + ' must be a date.');
  return v;
}
function int_(v, lo, hi, label, dflt) {
  if ((v === '' || v === null || v === undefined) && dflt !== undefined) return dflt;
  var n = Number(v); if (!isFinite(n) || Math.floor(n) !== n || n < lo || n > hi) throw fail_(label + ' must be a whole number from ' + lo + ' to ' + hi + '.');
  return n;
}
function idOk_(v, prefix) { return typeof v === 'string' && v.indexOf(prefix) === 0 && /^[a-z]_[A-Za-z0-9_-]{16}$/.test(v); }
function orgOf_(me, i) { // admins act in their own organization; the super admin names one
  if (me.role !== 'super') return me.orgId;
  var org = find_('Orgs', function (o) { return o.id === i.orgId; });
  if (!org) throw fail_('Choose an organization first.', 'NO_ORG');
  return org.id;
}
function orgName_(orgId) { var o = find_('Orgs', function (r) { return r.id === orgId; }); return o ? open_(o.dataEnc, 'Orgs|' + o.id).name : ''; }
function people_(orgId) { // decrypted people of one organization, for this request
  MEMO_.ppl = MEMO_.ppl || {};
  if (MEMO_.ppl[orgId]) return MEMO_.ppl[orgId];
  return MEMO_.ppl[orgId] = rows_('Users').filter(function (u) { return u.orgId === orgId && u.role !== 'super'; }).map(function (u) {
    var p = profileOf_(u);
    return { id: u.id, role: u.role, status: u.status, test: u.test === 'Y', lastActive: dayOf_(u.lastActive), createdOn: u.createdOn,
      firstName: p.firstName || '', lastName: p.lastName || '', name: ((p.firstName || '') + ' ' + (p.lastName || '')).trim(),
      phone: p.phone || '', email: p.email || '', education: p.education || '', skills: p.skills || [], otherTrainings: p.otherTrainings || [],
      state: p.state || '', district: p.district || '', board: p.board || '', jobRole: p.jobRole || '', mustChange: !!p.mustChange };
  });
}
function quizzesOf_(orgId) { return rows_('Quizzes').filter(function (q) { return q.orgId === orgId; }); }
function assignmentsOf_(orgId) { return rows_('Assignments').filter(function (a) { return a.orgId === orgId; }); }
function quizMap_(orgId) { var m = {}; quizzesOf_(orgId).forEach(function (q) { m[q.id] = q; }); return m; }
function decorate_(a, quiz, today) {
  var pr = progressOf(a, quiz ? quiz.attempts : 1, today);
  return { id: a.id, quizId: a.quizId, title: quiz ? quiz.title : '(removed)', userId: a.userId, trainerId: a.trainerId, batchId: a.batchId,
    assignedOn: a.assignedOn, dueDate: a.dueDate, status: pr.key, label: pr.label, done: pr.done, bestPct: a.bestPct === '' ? null : Number(a.bestPct),
    attempts: Number(a.attempts || 0), allowed: quiz ? Number(quiz.attempts) : 1, completedOn: a.completedOn, followUp: a.followUp,
    daysLeft: a.dueDate ? daysBetween(today, a.dueDate) : null };
}

// ---------------------------------------------------------------- everyone
function me_(i, me) {
  var p = me.profile;
  return { id: me.id, role: me.role, roleName: ROLE_NAMES[me.role], orgId: me.orgId, orgName: me.role === 'super' ? 'All organizations' : orgName_(me.orgId),
    firstName: p.firstName, lastName: p.lastName, email: p.email, phone: p.phone, mustChange: !!p.mustChange, theme: p.theme || '', test: me.test === 'Y',
    today: today_(), env: publicConfig_().env, profile: profileOut_(p), nameHistory: p.nameHistory || [], request: me.role === 'super' ? null : latestRequest_(me.id) };
}
function logout_(i, me) { remove_('Sessions', function (r) { return r.id === me.sid; }); return {}; }
function setTheme_(i, me) {
  var t = str_(i.theme, 32, 'Theme'); if (t && !/^[a-z0-9-]{1,32}$/.test(t)) throw fail_('That theme is not valid.');
  var u = find_('Users', function (r) { return r.id === me.id; }), p = profileOf_(u);
  if (t) p.theme = t; else delete p.theme;
  patch_('Users', me.id, { profileEnc: seal_(p, 'Users|' + me.id) });
  return { theme: t };
}

// ---------------------------------------------------------------- learners (and trainers who are assigned trainings)
function myHome_(i, me) {
  var today = today_(), qm = quizMap_(me.orgId);
  var mine = assignmentsOf_(me.orgId).filter(function (a) { return a.userId === me.id && qm[a.quizId] && qm[a.quizId].status !== 'archived'; })
    .map(function (a) { var d = decorate_(a, qm[a.quizId], today); d.count = Number(qm[a.quizId].count); d.timeLimit = Number(qm[a.quizId].timeLimit); d.passPct = Number(qm[a.quizId].passPct); return d; });
  mine.sort(function (a, b) { return (a.done - b.done) || String(a.dueDate || '9999').localeCompare(String(b.dueDate || '9999')); });
  var p = me.profile;
  var u = find_('Users', function (r) { return r.id === me.id; });
  return { assignments: mine, profile: profileOut_(p), history: historyOf_(u, p), nameHistory: p.nameHistory || [],
    trainingsCompleted: mine.filter(function (a) { return a.status === 'completed'; }).map(function (a) { return a.title; }).concat(p.otherTrainings || []),
    reminders: mine.filter(function (a) { return !a.done && a.dueDate; }).filter(function (a) { return a.daysLeft <= APP.reminderEveryDays; }).map(function (a) { return { id: a.id, title: a.title, daysLeft: a.daysLeft }; }) };
}
function profileOut_(p) {
  return { firstName: p.firstName || '', lastName: p.lastName || '', phone: p.phone || '', email: p.email || '', education: p.education || '',
    skills: p.skills || [], otherTrainings: p.otherTrainings || [], state: p.state || '', district: p.district || '', board: p.board || '', jobRole: p.jobRole || '' };
}
// ---- profile changes: people ask, an admin approves (the super admin approves admins' changes)
var REQUEST_FIELDS_ = ['firstName', 'lastName', 'phone', 'email', 'education', 'skills', 'otherTrainings', 'state', 'district', 'board', 'jobRole'];
function sameValue_(a, b) { return JSON.stringify(a === undefined ? '' : a) === JSON.stringify(b === undefined ? '' : b); }
function requestProfileChange_(i, me) {
  var u = find_('Users', function (r) { return r.id === me.id; }), cur = profileOf_(u), ask = i.changes;
  if (!ask || typeof ask !== 'object' || Array.isArray(ask)) throw fail_('The changes were not readable.');
  var merged = {}; REQUEST_FIELDS_.forEach(function (f) { merged[f] = ask[f] !== undefined ? ask[f] : cur[f]; });
  var clean = cleanPerson_(merged), changes = {};
  REQUEST_FIELDS_.forEach(function (f) { if (!sameValue_(clean[f], cur[f] === undefined ? (Array.isArray(clean[f]) ? [] : '') : cur[f])) changes[f] = clean[f]; });
  if (!Object.keys(changes).length) throw fail_('Nothing has changed yet.');
  if (u.role === 'admin' && changes.email === '') throw fail_('Admins need an email address.');
  taken_(clean, u.id); // an email or phone already used by someone else is refused now, not at approval
  var note = str_(i.note, 300, 'Note'), id = id_('r_');
  remove_('ProfileRequests', function (r) { return r.userId === me.id && r.status === 'pending'; }); // a new request replaces the waiting one
  insert_('ProfileRequests', { id: id, orgId: u.orgId, userId: u.id, role: u.role, status: 'pending', createdOn: new Date().toISOString(), decidedOn: '', decidedBy: '', test: u.test, dataEnc: seal_({ changes: changes, before: pick_(cur, Object.keys(changes)), note: note }, 'ProfileRequests|' + id) });
  audit_(u.orgId, me.id, 'profile change requested', me.id, Object.keys(changes).join(', '));
  return { request: latestRequest_(me.id) };
}
function pick_(o, keys) { var r = {}; keys.forEach(function (k) { r[k] = o[k] === undefined ? '' : o[k]; }); return r; }
function requestOut_(r) {
  var d = open_(r.dataEnc, 'ProfileRequests|' + r.id);
  return { id: r.id, userId: r.userId, role: r.role, status: r.status, createdOn: r.createdOn, decidedOn: r.decidedOn, changes: d.changes, before: d.before, note: d.note || '', reason: d.reason || '' };
}
function latestRequest_(userId) {
  var mine = rows_('ProfileRequests').filter(function (r) { return r.userId === userId; }).sort(function (a, b) { return b.createdOn.localeCompare(a.createdOn); });
  return mine[0] ? requestOut_(mine[0]) : null;
}
function cancelProfileRequest_(i, me) {
  remove_('ProfileRequests', function (r) { return r.userId === me.id && r.status === 'pending'; });
  audit_(me.orgId, me.id, 'profile change cancelled', me.id);
  return { request: latestRequest_(me.id) };
}
function approverCovers_(me, r) { // admins approve learners and trainers in their own organization; the super admin approves anyone, including admins
  if (me.role === 'super') return true;
  return r.orgId === me.orgId && (r.role === 'user' || r.role === 'trainer');
}
function listProfileRequests_(i, me) {
  var orgId = orgOf_(me, i), byId = {}; people_(orgId).forEach(function (p) { byId[p.id] = p; });
  rows_('Users').forEach(function (u) { if (u.orgId === orgId && u.role === 'admin' && me.role === 'super') { var p = profileOf_(u); byId[u.id] = { name: ((p.firstName || '') + ' ' + (p.lastName || '')).trim() }; } });
  return { requests: rows_('ProfileRequests').filter(function (r) { return r.orgId === orgId && r.status === 'pending' && approverCovers_(me, r) && byId[r.userId]; })
    .map(function (r) { var o = requestOut_(r); o.name = byId[r.userId].name; o.roleName = ROLE_NAMES[r.role]; return o; }) };
}
function decideProfileRequest_(i, me) {
  if (!idOk_(i.id, 'r_')) throw fail_('That request was not found.', 'NOT_FOUND');
  var r = find_('ProfileRequests', function (x) { return x.id === i.id; });
  if (!r || r.status !== 'pending' || !approverCovers_(me, r) || (me.role === 'super' && r.orgId !== orgOf_(me, i))) { audit_(me.orgId, me.id, 'denied', 'request ' + i.id); throw fail_('That request was not found, or someone already decided it.', 'NOT_FOUND'); }
  if (r.userId === me.id) throw fail_('Someone else must approve your own changes.');
  var d = open_(r.dataEnc, 'ProfileRequests|' + r.id), reason = str_(i.reason, 300, 'Reason'), now = new Date().toISOString();
  if (i.approve) {
    var u = find_('Users', function (x) { return x.id === r.userId; }); if (!u) throw fail_('That person no longer exists.', 'NOT_FOUND');
    var p = profileOf_(u), merged = {};
    REQUEST_FIELDS_.forEach(function (f) { merged[f] = d.changes[f] !== undefined ? d.changes[f] : p[f]; });
    var clean = cleanPerson_(merged), ix = taken_(clean, u.id);
    applyProfile_(p, clean, now);
    patch_('Users', u.id, { loginIx: ix.loginIx, phoneIx: ix.phoneIx, profileEnc: seal_(p, 'Users|' + u.id) });
  } else d.reason = reason;
  patch_('ProfileRequests', r.id, { status: i.approve ? 'approved' : 'rejected', decidedOn: now, decidedBy: me.id, dataEnc: seal_(d, 'ProfileRequests|' + r.id) });
  audit_(r.orgId, me.id, 'profile change ' + (i.approve ? 'approved' : 'rejected'), r.userId, Object.keys(d.changes).join(', '));
  return { status: i.approve ? 'approved' : 'rejected' };
}
// Apply approved or admin-made changes. A name change keeps the old name, with the moment it stopped being used,
// so every training stays on the person's record under the name it was earned with.
function applyProfile_(p, clean, now) {
  var oldName = ((p.firstName || '') + ' ' + (p.lastName || '')).trim(), newName = ((clean.firstName || '') + ' ' + (clean.lastName || '')).trim();
  if (oldName && oldName !== newName) { p.nameHistory = (p.nameHistory || []).concat([{ name: oldName, until: now }]); }
  PERSON_FIELDS_.forEach(function (f) { p[f] = clean[f]; });
  return p;
}
function nameAt_(p, iso) { // the name a person had at a moment
  var h = (p.nameHistory || []).slice().sort(function (a, b) { return a.until.localeCompare(b.until); });
  for (var k = 0; k < h.length; k++) if (iso && iso < h[k].until) return h[k].name;
  return ((p.firstName || '') + ' ' + (p.lastName || '')).trim();
}
function historyIndex_(orgId) { // quizzes and completed trainings of one organization, looked up once per request
  var x = { qm: {}, byUser: {} };
  rows_('Quizzes').forEach(function (q) { if (q.orgId === orgId) x.qm[q.id] = q; });
  rows_('Assignments').forEach(function (a) { if (a.orgId === orgId && a.status === 'completed' && x.qm[a.quizId]) (x.byUser[a.userId] = x.byUser[a.userId] || []).push(a); });
  return x;
}
function historyOf_(u, p, idx) { // every training completed, under the name it was earned with; it never changes when the name does
  idx = idx || historyIndex_(u.orgId); var qm = idx.qm;
  return (idx.byUser[u.id] || []).slice()
    .sort(function (a, b) { return a.completedOn.localeCompare(b.completedOn); })
    .map(function (a) { return { title: qm[a.quizId].title, completedOn: a.completedOn, pct: Number(a.bestPct), earnedAs: nameAt_(p, a.completedOn) }; });
}
function ownAssignment_(me, id) {
  if (!idOk_(id, 'g_')) throw fail_('That training was not found.', 'NOT_FOUND');
  var a = find_('Assignments', function (r) { return r.id === id; });
  if (!a || a.userId !== me.id || a.orgId !== me.orgId) { if (a) audit_(me.orgId, me.id, 'denied', 'assignment ' + id); throw fail_('That training was not found.', 'NOT_FOUND'); }
  var q = find_('Quizzes', function (r) { return r.id === a.quizId; });
  if (!q || q.status !== 'published') throw fail_('This quiz is not open right now.', 'CLOSED');
  return { a: a, q: q };
}
function startQuiz_(i, me) {
  var x = ownAssignment_(me, i.assignmentId);
  if (x.a.status === 'completed') throw fail_('You have already completed this training.', 'DONE');
  if (Number(x.a.attempts || 0) >= Number(x.q.attempts)) throw fail_('You have used all your tries for this quiz. Your trainer can help.', 'NO_TRIES');
  var qs = rows_('Questions').filter(function (r) { return r.quizId === x.q.id; }).sort(function (a, b) { return a.n - b.n; });
  return { quiz: { id: x.q.id, title: x.q.title, description: x.q.description, timeLimit: Number(x.q.timeLimit), passPct: Number(x.q.passPct), attemptsLeft: Number(x.q.attempts) - Number(x.a.attempts || 0) },
    questions: qs.map(function (r) { return { id: r.id, text: r.text, options: [r.a, r.b, r.c, r.d] }; }) }; // the correct answer never leaves the server here
}
function submitQuiz_(i, me) {
  if (!idOk_(i.attemptId, 't_')) throw fail_('That submission was not readable.');
  var prior = find_('Attempts', function (r) { return r.id === i.attemptId; });
  if (prior) { if (prior.userId !== me.id) throw fail_('That submission was not readable.'); return resultOf_(prior); } // a repeated send returns the first result
  var x = ownAssignment_(me, i.assignmentId);
  if (x.a.status === 'completed') throw fail_('You have already completed this training.', 'DONE');
  if (Number(x.a.attempts || 0) >= Number(x.q.attempts)) throw fail_('You have used all your tries for this quiz.', 'NO_TRIES');
  var ans = i.answers; if (!ans || typeof ans !== 'object' || Array.isArray(ans)) throw fail_('Your answers were not readable.');
  var qs = rows_('Questions').filter(function (r) { return r.quizId === x.q.id; }), score = 0, kept = {};
  qs.forEach(function (r) { var v = ans[r.id]; if (typeof v === 'string' && /^[ABCD]$/.test(v)) { kept[r.id] = v; if (v === r.correct) score++; } });
  var pct = percent(score, qs.length), passed = pct >= Number(x.q.passPct), now = new Date().toISOString();
  var started = typeof i.startedAt === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(i.startedAt) && i.startedAt <= now ? i.startedAt : now;
  var att = { id: i.attemptId, orgId: me.orgId, assignmentId: x.a.id, userId: me.id, quizId: x.q.id, startedAt: started, submittedAt: now, score: score, total: qs.length, pct: pct, answers: JSON.stringify(kept) };
  insert_('Attempts', att);
  var best = x.a.bestPct === '' ? pct : Math.max(Number(x.a.bestPct), pct);
  patch_('Assignments', x.a.id, { attempts: Number(x.a.attempts || 0) + 1, bestPct: best, status: passed ? 'completed' : 'assigned', completedOn: passed ? now : x.a.completedOn });
  audit_(me.orgId, me.id, 'quiz submitted', x.q.id, pct + '%');
  return resultOf_(att);
}
function resultOf_(att) {
  var q = find_('Quizzes', function (r) { return r.id === att.quizId; }), a = find_('Assignments', function (r) { return r.id === att.assignmentId; });
  var passed = Number(att.pct) >= Number(q.passPct);
  return { score: Number(att.score), total: Number(att.total), pct: Number(att.pct), passed: passed, passPct: Number(q.passPct),
    attemptsLeft: Math.max(0, Number(q.attempts) - Number(a.attempts || 0)), title: q.title };
}
function review_(i, me) { // answers are shown only once the training is finished
  if (!idOk_(i.assignmentId, 'g_')) throw fail_('That training was not found.', 'NOT_FOUND');
  var a = find_('Assignments', function (r) { return r.id === i.assignmentId && r.userId === me.id && r.orgId === me.orgId; });
  if (!a) throw fail_('That training was not found.', 'NOT_FOUND');
  var q = find_('Quizzes', function (r) { return r.id === a.quizId; });
  if (a.status !== 'completed' && Number(a.attempts || 0) < Number(q.attempts)) throw fail_('Answers are shown after you finish this training.', 'NOT_YET');
  var att = rows_('Attempts').filter(function (r) { return r.assignmentId === a.id; }).sort(function (x, y) { return y.submittedAt.localeCompare(x.submittedAt); })[0];
  var mine = att ? JSON.parse(att.answers) : {};
  return { title: q.title, items: rows_('Questions').filter(function (r) { return r.quizId === q.id; }).sort(function (x, y) { return x.n - y.n; })
    .map(function (r) { return { text: r.text, options: [r.a, r.b, r.c, r.d], correct: r.correct, mine: mine[r.id] || '' }; }) };
}

// ---------------------------------------------------------------- trainers
function trainerScope_(me, orgId) { // the assignments a trainer is responsible for
  var batches = rows_('Batches').filter(function (b) { return b.orgId === orgId && b.trainerIds.split(',').indexOf(me.id) >= 0; }).map(function (b) { return b.id; });
  return assignmentsOf_(orgId).filter(function (a) { return a.trainerId === me.id || (a.batchId && batches.indexOf(a.batchId) >= 0); });
}
function trainerHome_(i, me) {
  var today = today_(), qm = quizMap_(me.orgId), ppl = {}, list = trainerScope_(me, me.orgId);
  people_(me.orgId).forEach(function (p) { ppl[p.id] = p; });
  var rows = list.filter(function (a) { return qm[a.quizId] && ppl[a.userId]; }).map(function (a) {
    var d = decorate_(a, qm[a.quizId], today), p = ppl[a.userId];
    d.name = p.name; d.phone = p.phone; d.email = p.email; d.district = p.district; d.lastActive = p.lastActive;
    d.note = a.noteEnc ? open_(a.noteEnc, 'Assignments|' + a.id).note : '';
    return d;
  });
  return Object.assign(summarize_(rows, today, qm), { rows: rows, today: today });
}
function setFollowUp_(i, me) {
  if (!idOk_(i.assignmentId, 'g_')) throw fail_('That training was not found.', 'NOT_FOUND');
  var orgId = me.role === 'super' ? null : me.orgId;
  var a = find_('Assignments', function (r) { return r.id === i.assignmentId; });
  var allowed = a && (me.role === 'super' || a.orgId === orgId) && (me.role !== 'trainer' || trainerScope_(me, me.orgId).some(function (x) { return x.id === a.id; }));
  if (!allowed) { audit_(me.orgId, me.id, 'denied', 'follow-up ' + i.assignmentId); throw fail_('That training was not found.', 'NOT_FOUND'); }
  var date = date_(i.date, 'Follow-up date'), note = str_(i.note, 500, 'Note');
  patch_('Assignments', a.id, { followUp: date, noteEnc: note ? seal_({ note: note }, 'Assignments|' + a.id) : '' });
  audit_(a.orgId, me.id, 'follow-up set', a.id, date);
  return { followUp: date, note: note };
}

// Counts used by every dashboard.
function summarize_(rows, today, qm) {
  var split = { completed: 0, retry: 0, not_started: 0, overdue: 0, not_passed: 0 }, byQuiz = {}, trend = {}, sum = 0, scored = 0, followUps = 0;
  for (var k = 13; k >= 0; k--) trend[addDays(today, -k)] = 0;
  rows.forEach(function (d) {
    split[d.status]++;
    var b = byQuiz[d.quizId] = byQuiz[d.quizId] || { title: d.title, assigned: 0, completed: 0, sum: 0, n: 0 };
    b.assigned++; if (d.status === 'completed') b.completed++;
    if (d.bestPct !== null) { b.sum += d.bestPct; b.n++; sum += d.bestPct; scored++; }
    var day = dayOf_(d.completedOn); if (d.status === 'completed' && trend[day] !== undefined) trend[day]++;
    if (d.followUp && d.followUp <= today && !d.done) followUps++;
  });
  return {
    kpis: { assigned: rows.length, completed: split.completed, completionPct: percent(split.completed, rows.length), overdue: split.overdue, avgPct: scored ? Math.round(sum * 10 / scored) / 10 : null, followUpsDue: followUps,
      dueSoon: rows.filter(function (d) { return !d.done && d.daysLeft !== null && d.daysLeft >= 0 && d.daysLeft <= 3; }).length },
    split: split,
    byQuiz: Object.keys(byQuiz).map(function (id) { var b = byQuiz[id]; return { title: b.title, assigned: b.assigned, completed: b.completed, completionPct: percent(b.completed, b.assigned), avgPct: b.n ? Math.round(b.sum * 10 / b.n) / 10 : null }; }),
    trend: Object.keys(trend).map(function (d) { return { date: d, completed: trend[d] }; })
  };
}

// ---------------------------------------------------------------- admins (the super admin acts inside a chosen organization)
function orgDashboard_(i, me) {
  var orgId = orgOf_(me, i), today = today_(), qm = quizMap_(orgId), ppl = people_(orgId), byId = {};
  ppl.forEach(function (p) { byId[p.id] = p; });
  var rows = assignmentsOf_(orgId).filter(function (a) { return qm[a.quizId] && qm[a.quizId].status !== 'archived'; }).map(function (a) { return decorate_(a, qm[a.quizId], today); });
  var trainers = ppl.filter(function (p) { return p.role === 'trainer'; }).map(function (t) {
    var mine = rows.filter(function (d) { return d.trainerId === t.id; });
    return { id: t.id, name: t.name, assigned: mine.length, completionPct: percent(mine.filter(function (d) { return d.status === 'completed'; }).length, mine.length), overdue: mine.filter(function (d) { return d.status === 'overdue'; }).length };
  });
  var s = summarize_(rows, today, qm);
  s.kpis.learners = ppl.filter(function (p) { return p.role === 'user' && p.status === 'active'; }).length;
  s.kpis.trainers = trainers.length;
  s.kpis.quizzes = quizzesOf_(orgId).filter(function (q) { return q.status === 'published'; }).length;
  s.kpis.activeToday = ppl.filter(function (p) { return p.lastActive === today; }).length;
  s.kpis.pendingProfiles = rows_('ProfileRequests').filter(function (r) { return r.orgId === orgId && r.status === 'pending' && approverCovers_(me, r); }).length;
  return Object.assign(s, { trainers: trainers, orgName: orgName_(orgId), today: today,
    overdueList: rows.filter(function (d) { return d.status === 'overdue'; }).slice(0, 50).map(function (d) { var p = byId[d.userId] || {}; return { name: p.name, title: d.title, dueDate: d.dueDate, trainer: (byId[d.trainerId] || {}).name || '' }; }) });
}
function listPeople_(i, me) {
  var orgId = orgOf_(me, i), today = today_(), qm = quizMap_(orgId), asg = assignmentsOf_(orgId);
  var batches = rows_('Batches').filter(function (b) { return b.orgId === orgId; }), urows = {};
  rows_('Users').forEach(function (u) { urows[u.id] = u; });
  var hidx = historyIndex_(orgId);
  return { people: people_(orgId).map(function (p) {
    var mine = asg.filter(function (a) { return a.userId === p.id && qm[a.quizId]; }).map(function (a) { return decorate_(a, qm[a.quizId], today); });
    var out = Object.assign({}, p);
    out.trainingsAssigned = mine.map(function (d) { return d.title; });
    out.trainingsCompleted = mine.filter(function (d) { return d.status === 'completed'; }).map(function (d) { return d.title; }).concat(p.otherTrainings);
    var u = urows[p.id], full = profileOf_(u);
    out.previousNames = full.nameHistory || [];
    out.history = historyOf_(u, full, hidx);
    out.completion = mine.length ? mine.filter(function (d) { return d.status === 'completed'; }).length + ' of ' + mine.length : 'None assigned';
    out.batches = batches.filter(function (b) { return b.memberIds.split(',').indexOf(p.id) >= 0 || b.trainerIds.split(',').indexOf(p.id) >= 0; }).map(function (b) { return b.name; });
    return out;
  }) };
}
var PERSON_FIELDS_ = ['firstName', 'lastName', 'phone', 'email', 'education', 'skills', 'otherTrainings', 'state', 'district', 'board', 'jobRole'];
function cleanPerson_(x, n) {
  var at = n ? ' (row ' + n + ')' : '';
  var p = { firstName: str_(x.firstName, 60, 'First name' + at, true), lastName: str_(x.lastName, 60, 'Last name' + at),
    phone: str_(x.phone, 20, 'Phone' + at), email: str_(x.email, 120, 'Email' + at).toLowerCase(), education: str_(x.education, 40, 'Education' + at),
    skills: list_(x.skills, 30, 60, 'Work skills' + at), otherTrainings: list_(x.otherTrainings, 30, 80, 'Trainings completed' + at),
    state: str_(x.state, 60, 'State' + at), district: str_(x.district, 60, 'District' + at), board: str_(x.board, 60, 'Board' + at), jobRole: str_(x.jobRole, 60, 'Role' + at) };
  if (p.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email)) throw fail_('Email' + at + ' does not look right.');
  if (p.phone && !phoneDigits_(p.phone)) throw fail_('Phone' + at + ' needs at least 10 digits.');
  if (!p.email && !p.phone) throw fail_('Give an email or a phone number' + at + ', so the person can sign in.');
  var ed = EDUCATION.filter(function (e) { return e.toLowerCase() === p.education.toLowerCase(); })[0];
  if (p.education && !ed) throw fail_('Education' + at + ' must be School, Graduate or Post Graduate.');
  p.education = ed || '';
  return p;
}
function taken_(p, exceptId) { // sign-in names are unique across every organization
  var e = p.email ? mac_('email', p.email) : null, ph = p.phone ? mac_('phone', phoneDigits_(p.phone)) : null;
  var hit = find_('Users', function (r) { return r.id !== exceptId && ((e && r.loginIx === e) || (ph && r.phoneIx === ph)); });
  if (hit) throw fail_((e && hit.loginIx === e ? 'The email ' + p.email : 'The phone ' + p.phone) + ' is already used by another account.');
  return { loginIx: e || '', phoneIx: ph || '' };
}
function newUser_(orgId, role, p, hash, test, by) {
  var id = id_('u_'), ix = taken_(p);
  p.mustChange = true; p.tempSetOn = today_();
  var row = { id: id, orgId: orgId, role: role, status: 'active', loginIx: ix.loginIx, phoneIx: ix.phoneIx, createdOn: today_(), lastActive: '', pw: hash, test: test ? 'Y' : '', profileEnc: seal_(p, 'Users|' + id) };
  MEMO_.p = MEMO_.p || {}; MEMO_.p[id] = p;
  insert_('Users', row);
  if (MEMO_.ppl) delete MEMO_.ppl[orgId];
  return row;
}
function savePerson_(i, me) {
  var hash = i.id ? '' : hashPw_(checkNewPw_(i.password)); // slow hashing happens before the lock
  return locked_(function () { return savePersonLocked_(i, me, hash); });
}
function savePersonLocked_(i, me, hash) {
  var orgId = orgOf_(me, i), p = cleanPerson_(i.person || {}), role = i.role === 'trainer' ? 'trainer' : 'user';
  if (i.id) { // edit
    if (!idOk_(i.id, 'u_')) throw fail_('That person was not found.', 'NOT_FOUND');
    var u = find_('Users', function (r) { return r.id === i.id && r.orgId === orgId && (r.role === 'user' || r.role === 'trainer'); });
    if (!u) { audit_(orgId, me.id, 'denied', 'edit ' + i.id); throw fail_('That person was not found.', 'NOT_FOUND'); }
    var old = profileOf_(u), ix = taken_(p, u.id);
    applyProfile_(old, p, new Date().toISOString());
    var ch = { loginIx: ix.loginIx, phoneIx: ix.phoneIx, profileEnc: seal_(old, 'Users|' + u.id) };
    if (role !== u.role) { ch.role = role; remove_('Sessions', function (r) { return r.userId === u.id; }); }
    patch_('Users', u.id, ch);
    audit_(orgId, me.id, 'person updated', u.id);
    return { id: u.id };
  }
  var row = newUser_(orgId, role, p, hash, false, me.id);
  audit_(orgId, me.id, 'person added', row.id, role);
  return { id: row.id };
}
function importPeople_(i, me) {
  var list = i.rows;
  if (!Array.isArray(list) || !list.length) throw fail_('The file has no people in it.');
  if (list.length > 1000) throw fail_('Upload at most 1,000 people at a time.');
  var hash = hashPw_(checkNewPw_(i.password)); // one starting password for this upload; everyone must change it
  return locked_(function () { return importPeopleLocked_(i, me, list, hash); });
}
function importPeopleLocked_(i, me, list, hash) {
  var orgId = orgOf_(me, i);
  var clean = list.map(function (x, n) { var p = cleanPerson_(x, n + 2); p._role = String(x.access || '').toLowerCase() === 'trainer' ? 'trainer' : 'user'; p._batch = str_(x.batch, 80, 'Batch (row ' + (n + 2) + ')'); return p; });
  var seen = {};
  clean.forEach(function (p, n) { [p.email, phoneDigits_(p.phone)].forEach(function (k) { if (!k) return; if (seen[k]) throw fail_('Rows ' + seen[k] + ' and ' + (n + 2) + ' use the same email or phone.'); seen[k] = n + 2; }); });
  clean.forEach(function (p) { taken_(p); });
  var rows = clean.map(function (p) {
    var id = id_('u_'), role = p._role, batch = p._batch; delete p._role; delete p._batch;
    var ix = { loginIx: p.email ? mac_('email', p.email) : '', phoneIx: p.phone ? mac_('phone', phoneDigits_(p.phone)) : '' };
    p.mustChange = true; p.tempSetOn = today_();
    return { row: { id: id, orgId: orgId, role: role, status: 'active', loginIx: ix.loginIx, phoneIx: ix.phoneIx, createdOn: today_(), lastActive: '', pw: hash, test: '', profileEnc: seal_(p, 'Users|' + id) }, batch: batch };
  });
  insert_('Users', rows.map(function (r) { return r.row; }));
  // optional Batch column: put each person in that batch, creating it when needed
  var byName = {};
  rows.forEach(function (r) { if (r.batch) (byName[r.batch] = byName[r.batch] || []).push(r.row); });
  Object.keys(byName).forEach(function (name) {
    var b = find_('Batches', function (x) { return x.orgId === orgId && x.name.toLowerCase() === name.toLowerCase(); });
    var learners = byName[name].filter(function (r) { return r.role === 'user'; }).map(function (r) { return r.id; }), trainers = byName[name].filter(function (r) { return r.role === 'trainer'; }).map(function (r) { return r.id; });
    if (b) patch_('Batches', b.id, { memberIds: merge_(b.memberIds, learners), trainerIds: merge_(b.trainerIds, trainers) });
    else insert_('Batches', { id: id_('b_'), orgId: orgId, createdOn: today_(), test: '', trainerIds: trainers.join(','), memberIds: learners.join(','), name: name });
  });
  audit_(orgId, me.id, 'people uploaded', '', rows.length + ' people');
  return { added: rows.length, batches: Object.keys(byName) };
}
function merge_(csv, ids) { var a = csv ? csv.split(',') : []; ids.forEach(function (x) { if (a.indexOf(x) < 0) a.push(x); }); return a.join(','); }
function personIn_(orgId, id, me) {
  if (!idOk_(id, 'u_')) throw fail_('That person was not found.', 'NOT_FOUND');
  var u = find_('Users', function (r) { return r.id === id && r.orgId === orgId && (r.role === 'user' || r.role === 'trainer' || (me.role === 'super' && r.role === 'admin')); });
  if (!u) { audit_(orgId, me.id, 'denied', 'person ' + id); throw fail_('That person was not found.', 'NOT_FOUND'); }
  return u;
}
function setPersonStatus_(i, me) {
  var orgId = orgOf_(me, i), u = personIn_(orgId, i.id, me), st = i.status === 'paused' ? 'paused' : 'active';
  if (u.id === me.id) throw fail_('You cannot pause your own account.');
  patch_('Users', u.id, { status: st });
  if (st === 'paused') remove_('Sessions', function (r) { return r.userId === u.id; });
  audit_(orgId, me.id, 'person ' + st, u.id);
  return { status: st };
}
function resetPassword_(i, me) { // nobody can read a password; an admin can only set a new starting one
  var hash = hashPw_(checkNewPw_(i.password));
  return locked_(function () {
    var orgId = orgOf_(me, i), u = personIn_(orgId, i.id, me), p = profileOf_(u);
    if (u.id === me.id) throw fail_('Use "Change password" for your own account.');
    p.mustChange = true; p.tempSetOn = today_();
    patch_('Users', u.id, { pw: hash, profileEnc: seal_(p, 'Users|' + u.id) });
    remove_('Sessions', function (r) { return r.userId === u.id; });
    audit_(orgId, me.id, 'password reset', u.id);
    return {};
  });
}
function deletePerson_(i, me) { // erase: removes the person, their sessions and results, and their id from the trail
  var orgId = orgOf_(me, i), u = personIn_(orgId, i.id, me);
  if (u.id === me.id) throw fail_('You cannot delete your own account.');
  eraseUser_(u.id);
  audit_(orgId, me.id, 'person deleted', '(erased)');
  return {};
}
function eraseUser_(id) {
  remove_('Sessions', function (r) { return r.userId === id; });
  remove_('Attempts', function (r) { return r.userId === id; });
  remove_('Assignments', function (r) { return r.userId === id; });
  remove_('ProfileRequests', function (r) { return r.userId === id; });
  remove_('Users', function (r) { return r.id === id; });
  var b = {}; rows_('Batches').forEach(function (x) { if ((',' + x.memberIds + ',' + x.trainerIds + ',').indexOf(',' + id + ',') >= 0) b[x.id] = { memberIds: x.memberIds.split(',').filter(function (m) { return m !== id; }).join(','), trainerIds: x.trainerIds.split(',').filter(function (m) { return m !== id; }).join(',') }; });
  patchMany_('Batches', b);
  var t = {}; rows_('Assignments').forEach(function (a) { if (a.trainerId === id) t[a.id] = { trainerId: '' }; });
  patchMany_('Assignments', t);
  remove_('Audit', function (r) { return r.actorId === id || r.target === id; });
}
function exportPerson_(i, me) { // everything the portal holds about one person
  var orgId = orgOf_(me, i), u = personIn_(orgId, i.id, me), p = profileOf_(u), qm = quizMap_(orgId);
  return { person: profileOut_(p), previousNames: p.nameHistory || [], history: historyOf_(u, p), profileRequests: rows_('ProfileRequests').filter(function (r) { return r.userId === u.id; }).map(requestOut_), role: ROLE_NAMES[u.role], status: u.status, createdOn: u.createdOn,
    trainings: assignmentsOf_(orgId).filter(function (a) { return a.userId === u.id; }).map(function (a) { return decorate_(a, qm[a.quizId], today_()); }),
    attempts: rows_('Attempts').filter(function (r) { return r.userId === u.id; }).map(function (r) { return { quiz: (qm[r.quizId] || {}).title, submittedAt: r.submittedAt, score: r.score + '/' + r.total, pct: Number(r.pct) }; }) };
}

// ---- quizzes
function listQuizzes_(i, me) {
  var orgId = orgOf_(me, i), asg = assignmentsOf_(orgId);
  return { quizzes: quizzesOf_(orgId).map(function (q) {
    var mine = asg.filter(function (a) { return a.quizId === q.id; });
    return { id: q.id, title: q.title, description: q.description, status: q.status, createdOn: q.createdOn, passPct: Number(q.passPct), timeLimit: Number(q.timeLimit), attempts: Number(q.attempts), count: Number(q.count), test: q.test === 'Y',
      assigned: mine.length, completed: mine.filter(function (a) { return a.status === 'completed'; }).length };
  }) };
}
function importQuiz_(i, me) {
  var orgId = orgOf_(me, i);
  var meta = { title: str_(i.title, 120, 'Quiz title', true), description: str_(i.description, 400, 'Description'),
    passPct: int_(i.passPct, 1, 100, 'Pass mark', 60), timeLimit: int_(i.timeLimit, 0, 240, 'Time limit', 0), attempts: int_(i.attempts, 1, 10, 'Tries allowed', 2) };
  if (quizzesOf_(orgId).some(function (q) { return q.title.toLowerCase() === meta.title.toLowerCase() && q.status !== 'archived'; })) throw fail_('A quiz with this title already exists. Use a different title.');
  var qs = i.questions; if (!Array.isArray(qs) || !qs.length) throw fail_('The file has no questions in it.');
  if (qs.length > 200) throw fail_('A quiz can have at most 200 questions.');
  var id = id_('q_');
  var rows = qs.map(function (x, n) {
    var at = ' (row ' + (n + 2) + ')', o = {
      id: id_('k_'), quizId: id, orgId: orgId, n: n + 1, text: str_(x.text, 1000, 'Question' + at, true),
      a: str_(x.a, 300, 'Option A' + at, true), b: str_(x.b, 300, 'Option B' + at, true), c: str_(x.c, 300, 'Option C' + at, true), d: str_(x.d, 300, 'Option D' + at, true) };
    o.correct = correctLetter_(x.correct, [o.a, o.b, o.c, o.d]);
    if (!o.correct) throw fail_('Correct option' + at + ' must be A, B, C or D.');
    return o;
  });
  insert_('Questions', rows);
  insert_('Quizzes', { id: id, orgId: orgId, status: i.publish ? 'published' : 'draft', createdOn: today_(), createdBy: me.id, test: '', title: meta.title, passPct: meta.passPct, timeLimit: meta.timeLimit, attempts: meta.attempts, count: rows.length, description: meta.description });
  audit_(orgId, me.id, 'quiz uploaded', id, rows.length + ' questions');
  return { id: id, count: rows.length };
}
function correctLetter_(v, options) { // accepts A-D, 1-4, "Option B", or the option's own text
  var s = String(v === null || v === undefined ? '' : v).trim(), u = s.toUpperCase().replace(/^OPTION\s*/, '');
  if (/^[ABCD]$/.test(u)) return u;
  if (/^[1-4]$/.test(u)) return 'ABCD'[+u - 1];
  for (var k = 0; k < 4; k++) if (s && options[k].toLowerCase() === s.toLowerCase()) return 'ABCD'[k];
  return '';
}
function quizIn_(orgId, id, me) {
  if (!idOk_(id, 'q_')) throw fail_('That quiz was not found.', 'NOT_FOUND');
  var q = find_('Quizzes', function (r) { return r.id === id && r.orgId === orgId; });
  if (!q) { audit_(orgId, me.id, 'denied', 'quiz ' + id); throw fail_('That quiz was not found.', 'NOT_FOUND'); }
  return q;
}
function quizDetail_(i, me) {
  var orgId = orgOf_(me, i), q = quizIn_(orgId, i.id, me);
  return { quiz: { id: q.id, title: q.title, description: q.description, status: q.status, passPct: Number(q.passPct), timeLimit: Number(q.timeLimit), attempts: Number(q.attempts) },
    questions: rows_('Questions').filter(function (r) { return r.quizId === q.id; }).sort(function (a, b) { return a.n - b.n; }).map(function (r) { return { text: r.text, options: [r.a, r.b, r.c, r.d], correct: r.correct }; }) };
}
function setQuizStatus_(i, me) {
  var orgId = orgOf_(me, i), q = quizIn_(orgId, i.id, me), st = ['draft', 'published', 'archived'].indexOf(i.status) >= 0 ? i.status : null;
  if (!st) throw fail_('Choose draft, published or archived.');
  patch_('Quizzes', q.id, { status: st });
  audit_(orgId, me.id, 'quiz ' + st, q.id);
  return { status: st };
}

// ---- batches and assignments
function listBatches_(i, me) {
  var orgId = orgOf_(me, i);
  return { batches: rows_('Batches').filter(function (b) { return b.orgId === orgId; }).map(function (b) {
    return { id: b.id, name: b.name, createdOn: b.createdOn, trainerIds: b.trainerIds ? b.trainerIds.split(',') : [], memberIds: b.memberIds ? b.memberIds.split(',') : [] };
  }) };
}
function idsIn_(orgId, ids, roles, label) {
  if (!Array.isArray(ids)) ids = [];
  if (ids.length > 2000) throw fail_('Too many people in one go.');
  var ok = {}; people_(orgId).forEach(function (p) { if (roles.indexOf(p.role) >= 0) ok[p.id] = 1; });
  var out = [];
  ids.forEach(function (x) { if (!ok[x]) throw fail_('One of the ' + label + ' is not in this organization.'); if (out.indexOf(x) < 0) out.push(x); });
  return out;
}
function saveBatch_(i, me) {
  var orgId = orgOf_(me, i), name = str_(i.name, 80, 'Batch name', true);
  var trainers = idsIn_(orgId, i.trainerIds, ['trainer'], 'trainers'), members = idsIn_(orgId, i.memberIds, ['user', 'trainer'], 'learners');
  if (rows_('Batches').some(function (b) { return b.orgId === orgId && b.id !== i.id && b.name.toLowerCase() === name.toLowerCase(); })) throw fail_('A batch with this name already exists.');
  if (i.id) {
    if (!idOk_(i.id, 'b_') || !find_('Batches', function (b) { return b.id === i.id && b.orgId === orgId; })) throw fail_('That batch was not found.', 'NOT_FOUND');
    patch_('Batches', i.id, { name: name, trainerIds: trainers.join(','), memberIds: members.join(',') });
    audit_(orgId, me.id, 'batch updated', i.id);
    return { id: i.id };
  }
  var id = id_('b_');
  insert_('Batches', { id: id, orgId: orgId, createdOn: today_(), test: '', trainerIds: trainers.join(','), memberIds: members.join(','), name: name });
  audit_(orgId, me.id, 'batch added', id);
  return { id: id };
}
function assign_(i, me) {
  var orgId = orgOf_(me, i), q = quizIn_(orgId, i.quizId, me);
  if (q.status !== 'published') throw fail_('Publish the quiz before you assign it.');
  var due = date_(i.dueDate, 'Target completion date', true);
  if (due < today_()) throw fail_('The target completion date is in the past.');
  var batch = null, users = [], trainer = '';
  if (i.batchId) {
    batch = idOk_(i.batchId, 'b_') ? find_('Batches', function (b) { return b.id === i.batchId && b.orgId === orgId; }) : null;
    if (!batch) throw fail_('That batch was not found.', 'NOT_FOUND');
    users = batch.memberIds ? batch.memberIds.split(',') : [];
    trainer = batch.trainerIds ? batch.trainerIds.split(',')[0] : '';
  } else users = idsIn_(orgId, i.userIds, ['user', 'trainer'], 'learners');
  if (i.trainerId) trainer = idsIn_(orgId, [i.trainerId], ['trainer'], 'trainers')[0];
  if (!users.length) throw fail_('Choose at least one learner.');
  var have = {}; assignmentsOf_(orgId).forEach(function (a) { if (a.quizId === q.id) have[a.userId] = a; });
  var add = [], changes = {};
  users.forEach(function (u) {
    var a = have[u];
    if (a) { if (a.status !== 'completed') changes[a.id] = { dueDate: due, trainerId: trainer || a.trainerId, batchId: batch ? batch.id : a.batchId }; return; } // re-assigning moves the date, never duplicates
    add.push({ id: id_('g_'), orgId: orgId, quizId: q.id, userId: u, trainerId: trainer, batchId: batch ? batch.id : '', assignedOn: today_(), dueDate: due, status: 'assigned', bestPct: '', attempts: 0, completedOn: '', lastReminder: '', followUp: '', test: '', noteEnc: '' });
  });
  insert_('Assignments', add); patchMany_('Assignments', changes);
  audit_(orgId, me.id, 'quiz assigned', q.id, add.length + ' new, ' + Object.keys(changes).length + ' updated');
  return { added: add.length, updated: Object.keys(changes).length };
}

// ---- talent management
function talentOptions_(i, me) {
  var orgId = orgOf_(me, i), set = {}, states = {}, skills = {};
  quizzesOf_(orgId).forEach(function (q) { if (q.status !== 'draft') set[q.title] = 1; });
  people_(orgId).forEach(function (p) { p.otherTrainings.forEach(function (t) { set[t] = 1; }); if (p.state) states[p.state] = 1; p.skills.forEach(function (s) { skills[s] = 1; }); });
  return { trainings: Object.keys(set).sort(), states: Object.keys(states).sort(), skills: Object.keys(skills).sort(), education: EDUCATION };
}
function talentSearch_(i, me) {
  var orgId = orgOf_(me, i), want = list_(i.trainings, 50, 120, 'Trainings'), mode = i.mode === 'any' ? 'any' : 'all';
  var ed = str_(i.education, 40, 'Education'), st = str_(i.state, 60, 'State').toLowerCase(), dist = str_(i.district, 60, 'District').toLowerCase(), skill = str_(i.skill, 60, 'Skill').toLowerCase(), role = str_(i.jobRole, 60, 'Role').toLowerCase();
  var minPct = int_(i.minPct, 0, 100, 'Minimum score', 0), qm = quizMap_(orgId), today = today_(), asg = assignmentsOf_(orgId);
  var rank = { 'School': 1, 'Graduate': 2, 'Post Graduate': 3 };
  var out = people_(orgId).filter(function (p) { return p.status === 'active' && (p.role === 'user' || p.role === 'trainer'); }).map(function (p) {
    var done = {}, sum = 0, n = 0;
    asg.forEach(function (a) { if (a.userId !== p.id || !qm[a.quizId]) return; if (a.status === 'completed') { done[qm[a.quizId].title] = Number(a.bestPct); sum += Number(a.bestPct); n++; } });
    p.otherTrainings.forEach(function (t) { if (done[t] === undefined) done[t] = null; });
    var matched = want.filter(function (t) { return Object.prototype.hasOwnProperty.call(done, t); });
    return { p: p, matched: matched, avg: n ? Math.round(sum * 10 / n) / 10 : null, completed: Object.keys(done).length };
  }).filter(function (r) {
    var p = r.p;
    if (want.length && (mode === 'all' ? r.matched.length < want.length : !r.matched.length)) return false;
    if (ed && (rank[p.education] || 0) < (rank[ed] || 0)) return false; // "Graduate" also finds post graduates
    if (st && p.state.toLowerCase() !== st) return false;
    if (dist && p.district.toLowerCase().indexOf(dist) < 0) return false;
    if (role && p.jobRole.toLowerCase().indexOf(role) < 0) return false;
    if (skill && !p.skills.some(function (s) { return s.toLowerCase().indexOf(skill) >= 0; })) return false;
    if (minPct && (r.avg === null || r.avg < minPct)) return false;
    return true;
  }).sort(function (a, b) { return (b.matched.length - a.matched.length) || ((b.avg || 0) - (a.avg || 0)) || (b.completed - a.completed); });
  return { today: today, results: out.slice(0, 300).map(function (r) {
    var p = r.p;
    return { id: p.id, name: p.name, role: ROLE_NAMES[p.role], education: p.education, state: p.state, district: p.district, board: p.board, jobRole: p.jobRole, skills: p.skills, phone: p.phone, email: p.email, matched: r.matched, avgPct: r.avg, completed: r.completed };
  }), total: out.length };
}
function saveShortlist_(i, me) {
  var orgId = orgOf_(me, i), name = str_(i.name, 80, 'Shortlist name', true), role = str_(i.role, 80, 'Role');
  var ids = idsIn_(orgId, i.userIds, ['user', 'trainer'], 'people');
  if (!ids.length) throw fail_('Pick at least one person for the shortlist.');
  var crit = { trainings: list_(i.criteria && i.criteria.trainings, 50, 120, 'Trainings'), mode: i.criteria && i.criteria.mode === 'any' ? 'any' : 'all' };
  var id = id_('l_');
  insert_('Shortlists', { id: id, orgId: orgId, createdOn: today_(), createdBy: me.id, test: '', dataEnc: seal_({ name: name, role: role, userIds: ids, criteria: crit }, 'Shortlists|' + id) });
  audit_(orgId, me.id, 'shortlist saved', id, ids.length + ' people');
  return { id: id };
}
function listShortlists_(i, me) {
  var orgId = orgOf_(me, i), byId = {}; people_(orgId).forEach(function (p) { byId[p.id] = p; });
  return { shortlists: rows_('Shortlists').filter(function (s) { return s.orgId === orgId; }).map(function (s) {
    var d = open_(s.dataEnc, 'Shortlists|' + s.id);
    return { id: s.id, createdOn: s.createdOn, name: d.name, role: d.role, criteria: d.criteria, people: d.userIds.filter(function (u) { return byId[u]; }).map(function (u) { return { id: u, name: byId[u].name, phone: byId[u].phone, email: byId[u].email }; }) };
  }) };
}
function deleteShortlist_(i, me) {
  var orgId = orgOf_(me, i);
  if (!idOk_(i.id, 'l_') || !find_('Shortlists', function (s) { return s.id === i.id && s.orgId === orgId; })) throw fail_('That shortlist was not found.', 'NOT_FOUND');
  remove_('Shortlists', function (s) { return s.id === i.id; });
  audit_(orgId, me.id, 'shortlist deleted', i.id);
  return {};
}

// ---- end-of-day report (in the app; the same text is emailed each evening)
function dayReport_(i, me) {
  var orgId = me.role === 'super' ? orgOf_(me, i) : me.orgId;
  return reportFor_(me.role === 'trainer' ? { id: me.id, role: 'trainer' } : { role: 'admin' }, orgId, today_());
}
function reportFor_(who, orgId, today) {
  var qm = quizMap_(orgId), byId = {}; people_(orgId).forEach(function (p) { byId[p.id] = p; });
  var list = who.role === 'trainer' ? trainerScope_(who, orgId) : assignmentsOf_(orgId);
  var rows = list.filter(function (a) { return qm[a.quizId] && qm[a.quizId].status !== 'archived' && byId[a.userId]; }).map(function (a) { var d = decorate_(a, qm[a.quizId], today); d.name = byId[a.userId].name; return d; });
  var pick = function (f) { return rows.filter(f).map(function (d) { return { name: d.name, title: d.title, dueDate: d.dueDate, pct: d.bestPct, followUp: d.followUp }; }); };
  var attemptsToday = rows_('Attempts').filter(function (r) { return r.orgId === orgId && dayOf_(r.submittedAt) === today && rows.some(function (d) { return d.id === r.assignmentId; }); }).length;
  return { date: today, orgName: orgName_(orgId), attemptsToday: attemptsToday,
    completedToday: pick(function (d) { return d.status === 'completed' && dayOf_(d.completedOn) === today; }),
    overdue: pick(function (d) { return d.status === 'overdue'; }),
    dueSoon: pick(function (d) { return !d.done && d.daysLeft !== null && d.daysLeft >= 0 && d.daysLeft <= 3; }),
    followUps: pick(function (d) { return d.followUp && d.followUp <= today && !d.done; }),
    totals: summarize_(rows, today, qm).kpis };
}

// ---------------------------------------------------------------- super admin
function listOrgs_(i, me) {
  var users = rows_('Users'), asg = rows_('Assignments'), today = today_();
  return { orgs: rows_('Orgs').map(function (o) {
    var d = open_(o.dataEnc, 'Orgs|' + o.id), mine = asg.filter(function (a) { return a.orgId === o.id; });
    return { id: o.id, name: d.name, status: o.status, createdOn: o.createdOn, test: o.test === 'Y',
      admins: users.filter(function (u) { return u.orgId === o.id && u.role === 'admin'; }).map(function (u) { var p = profileOf_(u); return { id: u.id, name: (p.firstName + ' ' + (p.lastName || '')).trim(), email: p.email, status: u.status }; }),
      learners: users.filter(function (u) { return u.orgId === o.id && u.role === 'user'; }).length,
      trainers: users.filter(function (u) { return u.orgId === o.id && u.role === 'trainer'; }).length,
      assigned: mine.length, completed: mine.filter(function (a) { return a.status === 'completed'; }).length,
      pendingAdminChanges: rows_('ProfileRequests').filter(function (r) { return r.orgId === o.id && r.role === 'admin' && r.status === 'pending'; }).length,
      overdue: mine.filter(function (a) { return a.status !== 'completed' && a.dueDate && a.dueDate < today; }).length };
  }) };
}
function saveOrg_(i, me) {
  var name = str_(i.name, 100, 'Organization name', true);
  var dup = rows_('Orgs').some(function (o) { return o.id !== i.id && open_(o.dataEnc, 'Orgs|' + o.id).name.toLowerCase() === name.toLowerCase(); });
  if (dup) throw fail_('An organization with this name already exists.');
  if (i.id) {
    var o = idOk_(i.id, 'o_') ? find_('Orgs', function (r) { return r.id === i.id; }) : null; if (!o) throw fail_('That organization was not found.', 'NOT_FOUND');
    var st = i.status === 'paused' ? 'paused' : 'active';
    patch_('Orgs', o.id, { status: st, dataEnc: seal_({ name: name }, 'Orgs|' + o.id) });
    audit_(o.id, me.id, 'org updated', o.id, st);
    return { id: o.id };
  }
  var id = id_('o_');
  insert_('Orgs', { id: id, status: 'active', createdOn: today_(), test: '', dataEnc: seal_({ name: name }, 'Orgs|' + id) });
  audit_(id, me.id, 'org added', id);
  return { id: id };
}
function createAdmin_(i, me) {
  var hash = hashPw_(checkNewPw_(i.password));
  return locked_(function () {
    var orgId = orgOf_(me, i), p = cleanPerson_(i.person || {});
    if (!p.email) throw fail_('Admins need an email address.');
    var row = newUser_(orgId, 'admin', p, hash, false, me.id);
    audit_(orgId, me.id, 'admin added', row.id);
    return { id: row.id };
  });
}
function superDashboard_(i, me) {
  var orgs = listOrgs_(i, me).orgs, today = today_(), qm = {}, rows = [];
  rows_('Quizzes').forEach(function (q) { qm[q.id] = q; });
  rows_('Assignments').forEach(function (a) { if (qm[a.quizId] && qm[a.quizId].status !== 'archived') rows.push(decorate_(a, qm[a.quizId], today)); });
  var s = summarize_(rows, today, qm);
  s.kpis.orgs = orgs.length; s.kpis.learners = orgs.reduce(function (n, o) { return n + o.learners; }, 0); s.kpis.trainers = orgs.reduce(function (n, o) { return n + o.trainers; }, 0);
  s.byQuiz = []; // quiz titles stay inside their organization; the super admin opens an organization to see them
  return Object.assign(s, { orgs: orgs, today: today, backups: rows_('Backups').slice(-10).reverse().map(function (b) { return { at: b.at, kind: b.kind, name: b.name }; }), env: publicConfig_().env });
}
function auditLog_(i, me) {
  var names = {}; rows_('Orgs').forEach(function (o) { names[o.id] = open_(o.dataEnc, 'Orgs|' + o.id).name; });
  return { lines: rows_('Audit').slice(-200).reverse().map(function (a) { return { at: a.at, org: names[a.orgId] || '', actor: a.actorId, action: a.action, target: a.target, detail: a.detail }; }) };
}
function backupNow_(i, me) { var b = backup_('manual'); audit_('-', me.id, 'backup made', b.name); return b; }

// ---------------------------------------------------------------- routes
var STAFF_ = ['admin', 'super'];
var ROUTES_ = {
  login: { open: true, fn: login_ },
  me: { always: true, fn: me_ },
  logout: { always: true, write: true, fn: logout_ },
  changePassword: { always: true, slow: true, fn: changePassword_ },
  setTheme: { write: true, fn: setTheme_ },
  myHome: { roles: ['user', 'trainer'], fn: myHome_ },
  requestProfileChange: { roles: ['user', 'trainer', 'admin'], write: true, fn: requestProfileChange_ },
  cancelProfileRequest: { roles: ['user', 'trainer', 'admin'], write: true, fn: cancelProfileRequest_ },
  listProfileRequests: { roles: STAFF_, fn: listProfileRequests_ },
  decideProfileRequest: { roles: STAFF_, write: true, fn: decideProfileRequest_ },
  startQuiz: { roles: ['user', 'trainer'], fn: startQuiz_ },
  submitQuiz: { roles: ['user', 'trainer'], write: true, fn: submitQuiz_ },
  review: { roles: ['user', 'trainer'], fn: review_ },
  trainerHome: { roles: ['trainer'], fn: trainerHome_ },
  setFollowUp: { roles: ['trainer', 'admin', 'super'], write: true, fn: setFollowUp_ },
  dayReport: { roles: ['trainer', 'admin', 'super'], fn: dayReport_ },
  orgDashboard: { roles: STAFF_, fn: orgDashboard_ },
  listPeople: { roles: STAFF_, fn: listPeople_ },
  savePerson: { roles: STAFF_, slow: true, fn: savePerson_ },
  importPeople: { roles: STAFF_, slow: true, max: 600000, fn: importPeople_ },
  setPersonStatus: { roles: STAFF_, write: true, fn: setPersonStatus_ },
  resetPassword: { roles: STAFF_, slow: true, fn: resetPassword_ },
  deletePerson: { roles: STAFF_, write: true, fn: deletePerson_ },
  exportPerson: { roles: STAFF_, fn: exportPerson_ },
  listQuizzes: { roles: STAFF_, fn: listQuizzes_ },
  importQuiz: { roles: STAFF_, write: true, max: 400000, fn: importQuiz_ },
  quizDetail: { roles: STAFF_, fn: quizDetail_ },
  setQuizStatus: { roles: STAFF_, write: true, fn: setQuizStatus_ },
  listBatches: { roles: STAFF_, fn: listBatches_ },
  saveBatch: { roles: STAFF_, write: true, max: 100000, fn: saveBatch_ },
  assign: { roles: STAFF_, write: true, max: 100000, fn: assign_ },
  talentOptions: { roles: STAFF_, fn: talentOptions_ },
  talentSearch: { roles: STAFF_, fn: talentSearch_ },
  saveShortlist: { roles: STAFF_, write: true, max: 60000, fn: saveShortlist_ },
  listShortlists: { roles: STAFF_, fn: listShortlists_ },
  deleteShortlist: { roles: STAFF_, write: true, fn: deleteShortlist_ },
  listOrgs: { roles: ['super'], fn: listOrgs_ },
  saveOrg: { roles: ['super'], write: true, fn: saveOrg_ },
  createAdmin: { roles: ['super'], slow: true, fn: createAdmin_ },
  superDashboard: { roles: ['super'], fn: superDashboard_ },
  auditLog: { roles: ['super'], fn: auditLog_ },
  backupNow: { roles: ['super'], write: true, fn: backupNow_ }
};

// Owner functions (run from the Apps Script editor or by the project's own triggers),
// scheduled jobs (reminders, end-of-day reports, backups) and the sample data.

function owner_() { var a = Session.getActiveUser().getEmail(); return !!a && a === Session.getEffectiveUser().getEmail(); }
function ownerOnly_() { if (!owner_()) throw new Error('Only the owner can run this, from the Apps Script editor.'); }
function fromTrigger_(e) {
  if (!e || !e.triggerUid) return false;
  return ScriptApp.getProjectTriggers().some(function (t) { return t.getUniqueId() === String(e.triggerUid); });
}
function props_() { return PropertiesService.getScriptProperties(); }
function env_() { return props_().getProperty('ENV') || 'test'; }

// ---------------------------------------------------------------- setup (safe to run more than once)
function setup() {
  reset_(); ownerOnly_();
  var P = props_(), log = [];
  if (!P.getProperty('MASTER_KEY')) {
    if (P.getProperty('SHEET_ID')) throw new Error('MASTER_KEY is missing but data exists. Put the saved key back in Script properties. Do not create a new one, or the data cannot be read.');
    P.setProperty('MASTER_KEY', b64_(random_(32))); log.push('Created the encryption key. Copy MASTER_KEY from Project Settings > Script properties into a password manager.');
  }
  if (!P.getProperty('ENV')) P.setProperty('ENV', 'test');
  var ss;
  if (P.getProperty('SHEET_ID')) ss = SpreadsheetApp.openById(P.getProperty('SHEET_ID'));
  else { ss = SpreadsheetApp.create(APP.name + ' data (' + env_().toUpperCase() + ')'); P.setProperty('SHEET_ID', ss.getId()); log.push('Created the data Sheet: ' + ss.getUrl()); }
  MEMO_.ss = ss;
  Object.keys(SCHEMA).forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name), cols = SCHEMA[name];
    sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold');
    sh.setFrozenRows(1);
  });
  var first = ss.getSheetByName('Sheet1'); if (first && ss.getSheets().length > 1) ss.deleteSheet(first);
  if (!P.getProperty('SCRYPT_P')) { // time one password hash and make it cheaper if this account is slow
    P.setProperty('SCRYPT_P', '5'); var t = Date.now(); hashPw_('timing-check-only'); var ms = Date.now() - t;
    if (ms > 4000) P.setProperty('SCRYPT_P', '1');
    log.push('One password check takes about ' + Math.round(ms / 100) / 10 + ' s (cost ' + P.getProperty('SCRYPT_P') + ').');
  }
  if (!P.getProperty('BACKUP_FOLDER_ID')) {
    var folder = DriveApp.createFolder(APP.name + ' backups (' + env_().toUpperCase() + ')');
    P.setProperty('BACKUP_FOLDER_ID', folder.getId()); log.push('Created the backup folder in Drive: ' + folder.getUrl());
  }
  var have = ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); });
  var tz = tz_();
  if (have.indexOf('morning') < 0) ScriptApp.newTrigger('morning').timeBased().everyDays(1).atHour(9).inTimezone(tz).create();
  if (have.indexOf('nightly') < 0) ScriptApp.newTrigger('nightly').timeBased().everyDays(1).atHour(21).inTimezone(tz).create();
  if (have.indexOf('afterDeadline') < 0) ScriptApp.newTrigger('afterDeadline').timeBased().everyDays(1).atHour(0).inTimezone(tz).create();
  if (!rows_('Users').some(function (u) { return u.role === 'super'; })) {
    var email = Session.getEffectiveUser().getEmail(), pw = tempPassword_(), id = id_('u_');
    var p = { firstName: 'Super', lastName: 'Admin', email: email.toLowerCase(), phone: '', mustChange: true, tempSetOn: today_() };
    insert_('Users', { id: id, orgId: '-', role: 'super', status: 'active', loginIx: mac_('email', p.email), phoneIx: '', createdOn: today_(), lastActive: '', pw: hashPw_(pw), test: '', profileEnc: seal_(p, 'Users|' + id) });
    log.push('Super admin sign-in: ' + email + ' with starting password ' + pw + ' (shown only once; you will choose your own at first sign-in).');
  }
  log.push('Setup finished. Environment: ' + env_().toUpperCase() + '. Next: Deploy > New deployment > Web app.');
  log.forEach(function (l) { console.log(l); });
  return log.join('\n');
}
function tempPassword_() { // readable, no look-alike characters
  var abc = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789', b = random_(12), s = '';
  for (var i = 0; i < 12; i++) s += abc[b[i] % abc.length];
  return s.slice(0, 4) + '-' + s.slice(4, 8) + '-' + s.slice(8);
}

// If the super admin is locked out: gives the owner's super admin account a new starting password, shown once in the log.
function resetSuperAdmin() {
  reset_(); ownerOnly_();
  return locked_(function () {
    var ix = mac_('email', Session.getEffectiveUser().getEmail().toLowerCase());
    var u = find_('Users', function (r) { return r.role === 'super' && r.loginIx === ix; }) || find_('Users', function (r) { return r.role === 'super' && r.test !== 'Y'; });
    if (!u) throw new Error('No super admin found. Run setup.');
    var pw = tempPassword_(), p = profileOf_(u);
    p.mustChange = true; p.tempSetOn = today_();
    patch_('Users', u.id, { pw: hashPw_(pw), status: 'active', profileEnc: seal_(p, 'Users|' + u.id) });
    remove_('Sessions', function (r) { return r.userId === u.id; });
    CacheService.getScriptCache().remove('lock.' + u.loginIx);
    audit_('-', '-', 'super admin password reset by owner', u.id);
    console.log('Super admin sign-in: ' + p.email + ' with starting password ' + pw + ' (shown only once). Use the super admin sign-in page: add ?page=super to the web app address.');
    return p.email;
  });
}

// After sample data is gone, mark this copy as the production portal.
function markAsProduction() {
  reset_(); ownerOnly_();
  var left = ['Orgs', 'Users', 'Quizzes', 'Batches', 'Assignments', 'Shortlists', 'ProfileRequests'].filter(function (t) { return rows_(t).some(function (r) { return r.test === 'Y'; }); });
  if (left.length) throw new Error('Sample data is still here (' + left.join(', ') + '). Run removeSampleData first.');
  props_().setProperty('ENV', 'production');
  SpreadsheetApp.openById(props_().getProperty('SHEET_ID')).rename(APP.name + ' data (PRODUCTION)');
  audit_('-', '-', 'marked as production');
  console.log('This portal is now marked PRODUCTION. The TEST banner is gone after the next page load.');
}

// ---------------------------------------------------------------- scheduled jobs
function morning(e) { // reminders every few days for unfinished trainings
  reset_(); if (!fromTrigger_(e)) ownerOnly_();
  var r = sendReminders_(); console.log('Reminders: ' + JSON.stringify(r));
  return r;
}
function nightly(e) { // end-of-day reports, daily backup, tidy-up
  reset_(); if (!fromTrigger_(e)) ownerOnly_();
  var out = {};
  try { out.reports = sendDailyReports_(); } catch (x) { console.error('reports: ' + (x && x.stack || x)); }
  try { out.backup = backup_('daily').name; } catch (x) { console.error('backup: ' + (x && x.stack || x)); }
  reset_();
  var now = new Date().toISOString(), keepAudit = new Date(Date.now() - 180 * 864e5).toISOString(); // 180 days of logs
  remove_('Sessions', function (r) { return r.expires < now; });
  remove_('Audit', function (r) { return r.at < keepAudit; });
  console.log('Nightly: ' + JSON.stringify(out));
  return out;
}
function afterDeadline(e) { // just after midnight: back up when any quiz deadline ended yesterday
  reset_(); if (!fromTrigger_(e)) ownerOnly_();
  var y = addDays(today_(), -1);
  if (props_().getProperty('LAST_DEADLINE_BACKUP') === y) return 'already done';
  var ended = rows_('Assignments').some(function (a) { return a.dueDate === y; });
  if (!ended) return 'no deadline yesterday';
  var b = backup_('after deadline ' + y); props_().setProperty('LAST_DEADLINE_BACKUP', y);
  return b.name;
}

function backup_(kind) {
  var P = props_(), folder = DriveApp.getFolderById(P.getProperty('BACKUP_FOLDER_ID'));
  var stamp = Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd HH-mm');
  var name = APP.name + ' backup ' + stamp + ' (' + kind + ')';
  var copy = DriveApp.getFileById(P.getProperty('SHEET_ID')).makeCopy(name, folder); // the copy stays encrypted, like the original
  insert_('Backups', { id: id_('x_'), at: new Date().toISOString(), kind: kind, fileId: copy.getId(), name: name });
  var all = [], it = folder.getFiles();
  while (it.hasNext()) { var f = it.next(); all.push(f); }
  all.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
  all.slice(APP.keepBackups).forEach(function (f) { f.setTrashed(true); });
  return { name: name, at: new Date().toISOString() };
}

function mailable_(email) { return !!email && /@/.test(email) && !/\.example$/i.test(email); } // sample accounts never get mail
function appUrl_() { try { return ScriptApp.getService().getUrl() || ''; } catch (e) { return ''; } }
function h_(v) { return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
function mail_(to, subject, html, text) {
  MailApp.sendEmail({ to: to, subject: (env_() === 'test' ? '[TEST] ' : '') + subject, htmlBody: html, body: text, name: APP.name });
}

function sendReminders_() {
  var today = today_(), sent = 0, skipped = 0, inApp = 0, quota = MailApp.getRemainingDailyQuota();
  var reserve = rows_('Users').filter(function (u) { return u.role === 'trainer' || u.role === 'admin'; }).length; // keep room for tonight's reports
  var qm = {}; rows_('Quizzes').forEach(function (q) { qm[q.id] = q; });
  var due = rows_('Assignments').filter(function (a) { return qm[a.quizId] && qm[a.quizId].status === 'published' && reminderDue(a, today, APP.reminderEveryDays) && !progressOf(a, qm[a.quizId].attempts, today).done; });
  var byUser = {}; due.forEach(function (a) { (byUser[a.userId] = byUser[a.userId] || []).push(a); });
  var users = {}; rows_('Users').forEach(function (u) { users[u.id] = u; });
  var order = Object.keys(byUser).sort(function (x, y) { return minDue_(byUser[x]).localeCompare(minDue_(byUser[y])); }); // nearest deadline first
  var changes = {}, url = appUrl_();
  order.forEach(function (uid) {
    var u = users[uid]; if (!u || u.status !== 'active') return;
    var p = profileOf_(u), list = byUser[uid];
    list.forEach(function (a) { changes[a.id] = { lastReminder: today }; }); inApp++; // the app shows reminders on the learner's home page too
    if (!mailable_(p.email)) { skipped++; return; }
    if (quota - sent <= reserve) { skipped++; return; }
    var items = list.map(function (a) { var d = daysBetween(today, a.dueDate); return { t: qm[a.quizId].title, d: a.dueDate, w: d < 0 ? 'was due ' + (-d) + ' day(s) ago' : d === 0 ? 'is due today' : 'is due in ' + d + ' day(s)' }; });
    var html = '<p>Hello ' + h_(p.firstName) + ',</p><p>A friendly reminder about your training:</p><ul>' + items.map(function (x) { return '<li><b>' + h_(x.t) + '</b> ' + h_(x.w) + ' (' + h_(x.d) + ')</li>'; }).join('') + '</ul>' +
      (url ? '<p><a href="' + h_(url) + '">Open ' + h_(APP.name) + '</a></p>' : '') + '<p>Each quiz takes only a few minutes. You can do it.</p>';
    var text = 'Hello ' + p.firstName + ',\n\n' + items.map(function (x) { return '- ' + x.t + ' ' + x.w + ' (' + x.d + ')'; }).join('\n') + (url ? '\n\nOpen: ' + url : '');
    try { mail_(p.email, 'Reminder: training to complete', html, text); sent++; } catch (e) { console.error('reminder mail: ' + e); skipped++; }
  });
  patchMany_('Assignments', changes);
  return { learners: inApp, emailed: sent, notEmailed: skipped };
}
function minDue_(list) { return list.map(function (a) { return a.dueDate; }).sort()[0] || '9999'; }

function sendDailyReports_() {
  var today = today_(), sent = 0, url = appUrl_();
  rows_('Orgs').filter(function (o) { return o.status === 'active'; }).forEach(function (o) {
    rows_('Users').filter(function (u) { return u.orgId === o.id && u.status === 'active' && (u.role === 'trainer' || u.role === 'admin'); }).forEach(function (u) {
      var p = profileOf_(u); if (!mailable_(p.email)) return;
      var r = reportFor_(u.role === 'trainer' ? { id: u.id, role: 'trainer' } : { role: 'admin' }, o.id, today);
      if (u.role === 'trainer' && !r.totals.assigned) return;
      if (MailApp.getRemainingDailyQuota() < 1) return;
      try { mail_(p.email, 'End-of-day report ' + today + ' — ' + r.orgName, reportHtml_(r, p.firstName, url), reportText_(r)); sent++; } catch (e) { console.error('report mail: ' + e); }
    });
  });
  return { emailed: sent };
}
function reportHtml_(r, first, url) {
  var sec = function (title, list) {
    return '<h3>' + h_(title) + ' (' + list.length + ')</h3>' + (list.length ? '<ul>' + list.slice(0, 40).map(function (x) { return '<li>' + h_(x.name) + ' — ' + h_(x.title) + (x.dueDate ? ', due ' + h_(x.dueDate) : '') + (x.pct !== null && x.pct !== undefined ? ', best ' + h_(x.pct) + '%' : '') + '</li>'; }).join('') + (list.length > 40 ? '<li>and ' + (list.length - 40) + ' more in the app</li>' : '') + '</ul>' : '<p>None.</p>');
  };
  var t = r.totals;
  return '<p>Hello ' + h_(first) + ', here is today\'s summary for ' + h_(r.orgName) + '.</p>' +
    '<p><b>' + t.completionPct + '%</b> complete (' + t.completed + ' of ' + t.assigned + ' assigned) · ' + r.attemptsToday + ' quiz attempts today · ' + t.overdue + ' overdue</p>' +
    sec('Completed today', r.completedToday) + sec('Follow-ups due', r.followUps) + sec('Due in the next 3 days', r.dueSoon) + sec('Overdue', r.overdue) +
    (url ? '<p><a href="' + h_(url) + '">Open the dashboard</a></p>' : '');
}
function reportText_(r) {
  var t = r.totals;
  return r.orgName + ' — ' + r.date + '\n' + t.completionPct + '% complete (' + t.completed + ' of ' + t.assigned + '), ' + r.attemptsToday + ' attempts today, ' + t.overdue + ' overdue.\n' +
    'Completed today: ' + r.completedToday.length + '\nFollow-ups due: ' + r.followUps.length + '\nDue in 3 days: ' + r.dueSoon.length + '\nOverdue: ' + r.overdue.length;
}

// ---------------------------------------------------------------- sample data (all rows marked test = Y)
var SAMPLE_QUIZZES_ = [
  { title: 'Digital Literacy Basics', description: 'Safe and confident use of phones, computers and the internet.', passPct: 60, timeLimit: 10, attempts: 2, q: [
    ['Which of these is the strongest password?', 'Blue-River-Lamp-42!', 'password123', 'Rahul1990', '123456'],
    ['What does "URL" stand for?', 'Uniform Resource Locator', 'Universal Routing Link', 'User Record Locator', 'Unified Resource Line'],
    ['Which keys copy selected text on most Windows computers?', 'Ctrl + C', 'Ctrl + V', 'Ctrl + X', 'Ctrl + Z'],
    ['An email asks you to click a link and enter your bank PIN urgently. What is it most likely to be?', 'A phishing attempt', 'A bank update', 'A software update', 'A newsletter'],
    ['What does "https" with a padlock in the address bar tell you?', 'The connection to the site is encrypted', 'The site is owned by the government', 'The site has no advertisements', 'The site is free to use'],
    ['Which file type is a spreadsheet?', '.xlsx', '.mp3', '.jpg', '.exe'],
    ['What is the safest choice on public Wi-Fi?', 'Avoid entering passwords or payment details', 'Do your online banking', 'Share your files with everyone', 'Turn off your screen lock'],
    ['Which of these is cloud storage?', 'Google Drive', 'A USB pen drive', 'A printer', 'A keyboard'],
    ['What does two-step verification add to an account?', 'A second check, such as a code on your phone', 'A second email address', 'A faster internet connection', 'A backup printer'],
    ['What should you check before installing an app?', 'That it comes from the official app store, and what permissions it asks for', 'That your antivirus is turned off', 'That your friends know your password', 'Nothing, all apps are safe']] },
  { title: 'Workplace Safety', description: 'Everyday safety at work: fire, lifting, hazards and first steps in an emergency.', passPct: 70, timeLimit: 8, attempts: 2, q: [
    ['You see a small fire start in a waste bin. What should you do first?', 'Raise the alarm and warn people nearby', 'Open all the windows', 'Keep working and watch it', 'Leave without telling anyone'],
    ['The PASS method for a fire extinguisher starts with which step?', 'Pull the pin', 'Push the handle', 'Point at the top of the flames', 'Pour water first'],
    ['On safety signs, which colour usually shows a safe condition, such as a first-aid point or an exit?', 'Green', 'Red', 'Yellow', 'Blue'],
    ['What does PPE stand for?', 'Personal Protective Equipment', 'Public Police Emergency', 'Personal Power Engine', 'Primary Plant Equipment'],
    ['How should you lift a heavy box?', 'Bend your knees and keep your back straight', 'Bend at the waist with straight legs', 'Twist your body while lifting', 'Lift it quickly with one hand'],
    ['What must be kept clear at all times?', 'Fire exits and escape routes', 'Desks', 'Cupboards', 'Notice boards'],
    ['A colleague is injured at work. Who should you tell first?', 'Your supervisor or the first-aid person', 'Nobody', 'Only your friends', 'A customer'],
    ['A wet floor with no warning sign is an example of a:', 'Hazard', 'Benefit', 'Fire drill', 'Policy']] },
  { title: 'Customer Service Essentials', description: 'Listening, calming upset customers and closing every conversation well.', passPct: 60, timeLimit: 8, attempts: 3, q: [
    ['What is "active listening"?', 'Giving full attention and confirming what the customer said', 'Waiting for your turn to talk', 'Doing other work while the customer talks', 'Interrupting to save time'],
    ['A customer is upset about a delay. What is the best first response?', 'Acknowledge how they feel and apologise for the trouble', 'Explain that it is not your fault', 'Transfer them without explaining', 'Ask them to call back later'],
    ['What does "first contact resolution" mean?', 'Solving the problem in the first conversation', 'Calling the customer before they call you', 'The first complaint of the day', 'The first customer you ever served'],
    ['Which of these is an open question?', '"How can I help you today?"', '"Is it broken?"', '"Did you pay?"', '"Is your name Ravi?"'],
    ['When you promise to call a customer back, you should:', 'Give a time and keep it', 'Avoid giving any time', 'Call only if you are free', 'Ask the customer to call you instead'],
    ['Why is customer feedback useful?', 'It shows what to improve', 'It is always positive', 'It replaces training', 'It is not useful'],
    ['What should you never share with a caller whose identity you have not checked?', "The customer's personal account details", "The office's public phone number", 'Business hours', 'The website address'],
    ['A good way to end a service call is to:', 'Sum up what was done and ask if anything else is needed', 'Hang up as soon as possible', 'Promise a discount', 'Transfer the call to someone else']] }
];
var SAMPLE_QUIZ_B_ = { title: 'Basic Numeracy', description: 'Everyday numbers: percentages, units and simple sums.', passPct: 60, timeLimit: 6, attempts: 2, q: [
  ['What is 25% of 200?', '50', '40', '75', '25'],
  ['What is 7 × 8?', '56', '54', '48', '64'],
  ['How many metres are in 1 kilometre?', '1000', '100', '10', '10000'],
  ['What is 3/4 written as a decimal?', '0.75', '0.34', '0.43', '0.7'],
  ['A shirt costs ₹400. With a 10% discount, what do you pay?', '₹360', '₹390', '₹350', '₹40'],
  ['What is 15 + 27?', '42', '32', '41', '52']] };

function addSampleData() {
  reset_(); ownerOnly_();
  if (env_() === 'production') throw new Error('This is the production portal. Sample data goes only in the test portal.');
  return seedSample_();
}
function seedSample_() { // also used by the preview and tests
  if (rows_('Orgs').some(function (o) { return o.test === 'Y'; })) throw new Error('Sample data is already here. Run removeSampleData first if you want a fresh copy.');
  var pw = tempPassword_(), hash = hashPw_(pw), today = today_();
  return locked_(function () {
    var orgA = id_('o_'), orgB = id_('o_');
    insert_('Orgs', [{ id: orgA, status: 'active', createdOn: today, test: 'Y', dataEnc: seal_({ name: 'Sample Skills Mission (TEST)' }, 'Orgs|' + orgA) },
      { id: orgB, status: 'active', createdOn: today, test: 'Y', dataEnc: seal_({ name: 'Demo Organization B (TEST)' }, 'Orgs|' + orgB) }]);
    var made = [], users = [], ids = {};
    var add = function (org, role, key, first, last, extra) {
      var id = id_('u_'), n = made.length + 1;
      var p = Object.assign({ firstName: first, lastName: last, email: key + '@sample.example', phone: '90000' + ('00000' + (100 + n)).slice(-5), education: 'Graduate', skills: [], otherTrainings: [], state: 'Madhya Pradesh', district: 'Bhopal', board: 'CBSE', jobRole: '' }, extra || {});
      if (p.mustChange) p.tempSetOn = today;
      users.push({ id: id, orgId: org, role: role, status: 'active', loginIx: mac_('email', p.email), phoneIx: mac_('phone', phoneDigits_(p.phone)), createdOn: today, lastActive: '', pw: hash, test: 'Y', profileEnc: seal_(p, 'Users|' + id) });
      made.push({ role: ROLE_NAMES[role], org: org === orgA ? 'A' : org === orgB ? 'B' : '-', email: p.email, phone: p.phone, name: first + ' ' + last });
      ids[key] = id; return id;
    };
    add('-', 'super', 'super.tester', 'Sample', 'Super Admin', { jobRole: 'Programme director' });
    add(orgA, 'admin', 'asha.verma', 'Asha', 'Verma', { jobRole: 'Programme manager', education: 'Post Graduate' });
    add(orgA, 'admin', 'vikram.rao', 'Vikram', 'Rao', { jobRole: 'Operations lead' });
    add(orgA, 'trainer', 'neha.sharma', 'Neha', 'Sharma', { jobRole: 'Trainer', skills: ['Coaching', 'Digital skills'], education: 'Post Graduate' });
    add(orgA, 'trainer', 'arjun.mehta', 'Arjun', 'Mehta', { jobRole: 'Trainer', skills: ['Safety', 'Customer service'], district: 'Indore' });
    var L = [
      ['priya.singh', 'Priya', 'Singh', { education: 'Post Graduate', skills: ['MS Excel', 'Data entry', 'Hindi typing'], otherTrainings: ['First Aid Basics'], jobRole: 'Data entry operator', district: 'Bhopal' }],
      ['rohan.das', 'Rohan', 'Das', { education: 'Graduate', skills: ['Customer service', 'Sales'], jobRole: 'Customer service associate', state: 'Uttar Pradesh', district: 'Lucknow', board: 'State Board' }],
      ['kavya.iyer', 'Kavya', 'Iyer', { education: 'Graduate', skills: ['Accounts', 'Tally'], jobRole: 'Accounts assistant', district: 'Indore', mustChange: true }],
      ['imran.khan', 'Imran', 'Khan', { education: 'School', skills: ['Driving', 'Warehouse'], jobRole: 'Warehouse associate', state: 'Uttar Pradesh', district: 'Kanpur', board: 'State Board' }],
      ['meera.joshi', 'Meera', 'Joshi', { education: 'Graduate', skills: ['Teaching', 'MS Word'], jobRole: 'Field coordinator', state: 'Rajasthan', district: 'Jaipur', board: 'ICSE' }],
      ['sanjay.patel', 'Sanjay', 'Patel', { education: 'School', skills: ['Electrical work'], jobRole: 'Electrician', district: 'Bhopal', board: 'State Board' }],
      ['anjali.nair', 'Anjali', 'Nair', { education: 'Post Graduate', skills: ['Customer service', 'English communication', 'MS Excel'], otherTrainings: ['Communication Skills Workshop'], jobRole: 'Team leader', district: 'Gwalior' }],
      ['deepak.yadav', 'Deepak', 'Yadav', { education: 'Graduate', skills: ['Sales', 'Hindi typing'], jobRole: 'Sales executive', state: 'Bihar', district: 'Patna', board: 'State Board' }]];
    L.forEach(function (x) { add(orgA, 'user', x[0], x[1], x[2], x[3]); });
    add(orgB, 'admin', 'farah.ali', 'Farah', 'Ali', { jobRole: 'Centre head' });
    add(orgB, 'trainer', 'karan.gill', 'Karan', 'Gill', { jobRole: 'Trainer', state: 'Punjab', district: 'Ludhiana' });
    add(orgB, 'user', 'lata.kumari', 'Lata', 'Kumari', { state: 'Punjab', district: 'Ludhiana', skills: ['Tailoring'] });
    add(orgB, 'user', 'manoj.tiwari', 'Manoj', 'Tiwari', { state: 'Punjab', district: 'Amritsar', education: 'School' });
    add(orgB, 'user', 'sunita.devi', 'Sunita', 'Devi', { state: 'Punjab', district: 'Jalandhar', skills: ['Book-keeping'] });
    insert_('Users', users);

    var quizzes = [], questions = [];
    var mkQuiz = function (org, s) {
      var id = id_('q_');
      quizzes.push({ id: id, orgId: org, status: 'published', createdOn: addDays(today, -20), createdBy: '', test: 'Y', title: s.title, passPct: s.passPct, timeLimit: s.timeLimit, attempts: s.attempts, count: s.q.length, description: s.description });
      s.q.forEach(function (x, n) { // the right answer is written first above; rotate it so it lands on A, B, C or D
        var shift = (n * 3 + 1) % 4, opts = [x[1], x[2], x[3], x[4]], rot = opts.slice(4 - shift).concat(opts.slice(0, 4 - shift));
        questions.push({ id: id_('k_'), quizId: id, orgId: org, n: n + 1, text: x[0], a: rot[0], b: rot[1], c: rot[2], d: rot[3], correct: 'ABCD'[shift] });
      });
      return id;
    };
    var qA = SAMPLE_QUIZZES_.map(function (s) { return mkQuiz(orgA, s); }), qB = mkQuiz(orgB, SAMPLE_QUIZ_B_);
    insert_('Quizzes', quizzes); insert_('Questions', questions);

    var bA1 = id_('b_'), bA2 = id_('b_'), bB = id_('b_');
    insert_('Batches', [
      { id: bA1, orgId: orgA, createdOn: addDays(today, -21), test: 'Y', trainerIds: ids['neha.sharma'], memberIds: ['priya.singh', 'kavya.iyer', 'sanjay.patel', 'anjali.nair'].map(function (k) { return ids[k]; }).join(','), name: 'Bhopal Batch 1' },
      { id: bA2, orgId: orgA, createdOn: addDays(today, -21), test: 'Y', trainerIds: ids['arjun.mehta'], memberIds: ['rohan.das', 'imran.khan', 'meera.joshi', 'deepak.yadav'].map(function (k) { return ids[k]; }).join(','), name: 'North Batch 2' },
      { id: bB, orgId: orgB, createdOn: addDays(today, -10), test: 'Y', trainerIds: ids['karan.gill'], memberIds: ['lata.kumari', 'manoj.tiwari', 'sunita.devi'].map(function (k) { return ids[k]; }).join(','), name: 'Punjab Batch' }]);

    // results: some people doing well, some behind, some overdue
    var asg = [], atts = [], plan = [ // [person, quiz index, due offset, attempts, pct, completed days ago]
      ['priya.singh', 0, -2, 1, 90, 6], ['priya.singh', 1, 5, 1, 87.5, 2], ['priya.singh', 2, 9, 1, 100, 1],
      ['kavya.iyer', 0, -2, 0], ['kavya.iyer', 1, 5, 0],
      ['sanjay.patel', 0, -2, 2, 50], ['sanjay.patel', 1, 5, 1, 62.5],
      ['anjali.nair', 0, -2, 1, 80, 8], ['anjali.nair', 2, 9, 1, 87.5, 0], ['anjali.nair', 1, 5, 0],
      ['rohan.das', 2, 2, 1, 75, 3], ['rohan.das', 1, 1, 0],
      ['imran.khan', 1, -1, 0], ['imran.khan', 2, 2, 1, 50],
      ['meera.joshi', 0, 6, 1, 70, 4], ['meera.joshi', 2, 2, 1, 62.5, 5],
      ['deepak.yadav', 2, 2, 0], ['deepak.yadav', 0, 6, 1, 100, 0]];
    var trainerOf = function (k) { return ['priya.singh', 'kavya.iyer', 'sanjay.patel', 'anjali.nair'].indexOf(k) >= 0 ? ids['neha.sharma'] : ids['arjun.mehta']; };
    var batchOf = function (k) { return trainerOf(k) === ids['neha.sharma'] ? bA1 : bA2; };
    plan.forEach(function (x, n) {
      var q = SAMPLE_QUIZZES_[x[1]], tries = x[3], pct = x[4], doneAgo = x[5], gid = id_('g_'), passed = tries && pct >= q.passPct;
      var a = { id: gid, orgId: orgA, quizId: qA[x[1]], userId: ids[x[0]], trainerId: trainerOf(x[0]), batchId: batchOf(x[0]), assignedOn: addDays(today, -14), dueDate: addDays(today, x[2]), status: passed ? 'completed' : 'assigned',
        bestPct: tries ? pct : '', attempts: tries, completedOn: '', lastReminder: n % 3 ? addDays(today, -3) : '', followUp: x[0] === 'imran.khan' ? today : x[0] === 'sanjay.patel' ? addDays(today, 1) : '', test: 'Y', noteEnc: '' };
      for (var t = 0; t < tries; t++) {
        var ago = doneAgo !== undefined ? doneAgo + (tries - 1 - t) : 4 + t, at = new Date(Date.now() - ago * 864e5).toISOString(), p = t === tries - 1 ? pct : Math.max(0, pct - 25);
        var total = q.q.length, score = Math.round(p * total / 100);
        atts.push({ id: id_('t_'), orgId: orgA, assignmentId: gid, userId: ids[x[0]], quizId: qA[x[1]], startedAt: at, submittedAt: at, score: score, total: total, pct: percent(score, total), answers: '{}' });
        if (passed && t === tries - 1) a.completedOn = at;
      }
      if (a.followUp) a.noteEnc = seal_({ note: x[0] === 'imran.khan' ? 'Phone call: will finish this week.' : 'Needs help with question wording.' }, 'Assignments|' + gid);
      asg.push(a);
    });
    ['lata.kumari', 'manoj.tiwari', 'sunita.devi'].forEach(function (k, n) {
      var gid = id_('g_'), done = n === 0;
      asg.push({ id: gid, orgId: orgB, quizId: qB, userId: ids[k], trainerId: ids['karan.gill'], batchId: bB, assignedOn: addDays(today, -7), dueDate: addDays(today, n === 2 ? -1 : 4), status: done ? 'completed' : 'assigned', bestPct: done ? 83.3 : '', attempts: done ? 1 : 0, completedOn: done ? new Date(Date.now() - 2 * 864e5).toISOString() : '', lastReminder: '', followUp: '', test: 'Y', noteEnc: '' });
      if (done) atts.push({ id: id_('t_'), orgId: orgB, assignmentId: gid, userId: ids[k], quizId: qB, startedAt: asg[asg.length - 1].completedOn, submittedAt: asg[asg.length - 1].completedOn, score: 5, total: 6, pct: 83.3, answers: '{}' });
    });
    insert_('Assignments', asg); insert_('Attempts', atts);
    var rq = id_('r_'); // one profile change waiting for the admin, to show approvals
    insert_('ProfileRequests', { id: rq, orgId: orgA, userId: ids['meera.joshi'], role: 'user', status: 'pending', createdOn: new Date().toISOString(), decidedOn: '', decidedBy: '', test: 'Y',
      dataEnc: seal_({ changes: { lastName: 'Joshi Kulkarni', district: 'Udaipur' }, before: { lastName: 'Joshi', district: 'Jaipur' }, note: 'Name after marriage, and I moved.' }, 'ProfileRequests|' + rq) });
    audit_('-', '-', 'sample data added', '', made.length + ' people');
    var lines = ['Sample data added. Every sample account uses this password: ' + pw + '  (shown only once)', 'Kavya Iyer must choose a new password at first sign-in, to show that step.', ''];
    made.forEach(function (m) { lines.push(m.role + ' | org ' + m.org + ' | ' + m.name + ' | ' + m.email + ' | ' + m.phone); });
    console.log(lines.join('\n'));
    return { password: pw, accounts: made };
  });
}
function removeSampleData() {
  reset_(); ownerOnly_();
  return removeSample_();
}
function removeSample_() {
  return locked_(function () {
    var orgs = rows_('Orgs').filter(function (o) { return o.test === 'Y'; }).map(function (o) { return o.id; });
    var users = rows_('Users').filter(function (u) { return u.test === 'Y' || orgs.indexOf(u.orgId) >= 0; }).map(function (u) { return u.id; });
    var inOrg = function (r) { return orgs.indexOf(r.orgId) >= 0; };
    remove_('Sessions', function (r) { return users.indexOf(r.userId) >= 0; });
    remove_('Attempts', function (r) { return inOrg(r) || users.indexOf(r.userId) >= 0; });
    remove_('Assignments', function (r) { return inOrg(r) || r.test === 'Y' || users.indexOf(r.userId) >= 0; });
    remove_('Questions', inOrg);
    remove_('Quizzes', function (r) { return inOrg(r) || r.test === 'Y'; });
    remove_('Batches', function (r) { return inOrg(r) || r.test === 'Y'; });
    remove_('Shortlists', function (r) { return inOrg(r) || r.test === 'Y'; });
    remove_('ProfileRequests', function (r) { return inOrg(r) || r.test === 'Y' || users.indexOf(r.userId) >= 0; });
    remove_('Audit', function (r) { return inOrg(r) || users.indexOf(r.actorId) >= 0 || users.indexOf(r.target) >= 0; });
    remove_('Users', function (r) { return users.indexOf(r.id) >= 0; });
    remove_('Orgs', function (r) { return orgs.indexOf(r.id) >= 0; });
    var msg = 'Removed sample data: ' + orgs.length + ' organizations and ' + users.length + ' accounts.';
    console.log(msg); return msg;
  });
}
