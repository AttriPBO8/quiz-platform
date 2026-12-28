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
