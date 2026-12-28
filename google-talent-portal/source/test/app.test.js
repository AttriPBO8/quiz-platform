'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const nodeCrypto = require('crypto');
const { load, ready, dist } = require('./load.js');

const code = fs.readFileSync(path.join(dist, 'Code.gs'), 'utf8');
const page = fs.readFileSync(path.join(dist, 'Index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8');

// ---------------------------------------------------------------- 1. public names and owner functions
test('only intended top-level names lack a trailing underscore', () => {
  const names = [...code.matchAll(/^function ([A-Za-z0-9_$]+)\s*\(/gm)].map((m) => m[1]);
  const shared = ['daysBetween', 'addDays', 'progressOf', 'reminderDue', 'percent'];
  const allowed = ['doGet', 'api', 'setup', 'resetSuperAdmin', 'markAsProduction', 'morning', 'nightly', 'afterDeadline', 'addSampleData', 'removeSampleData'].concat(shared);
  const open = names.filter((n) => !n.endsWith('_'));
  assert.deepEqual(open.filter((n) => allowed.indexOf(n) < 0), [], 'unexpected public functions');
  // shared helpers are pure: they take plain values and touch no service
  shared.forEach((n) => { const body = code.split('function ' + n)[1].split('\n\n')[0]; assert.ok(!/Sheet|Properties|Mail|Drive|Session/.test(body), n + ' must stay pure'); });
});

test('owner functions refuse visitors', () => {
  const T = ready();
  for (const fn of ['setup', 'resetSuperAdmin', 'markAsProduction', 'morning', 'nightly', 'afterDeadline', 'addSampleData', 'removeSampleData']) {
    assert.throws(() => T.ctx[fn](), /Only the owner/, fn);
  }
  // a forged trigger id is not enough
  assert.throws(() => T.ctx.nightly({ triggerUid: 'tr_fake' }), /Only the owner/);
  // the project's own trigger is allowed
  const uid = T.st.triggers.filter((t) => t.fn === 'morning')[0].id;
  assert.doesNotThrow(() => T.ctx.morning({ triggerUid: uid }));
});

test('setup is safe to run twice and creates tabs, triggers, key and one super admin', () => {
  const T = load();
  T.asOwner(() => T.ctx.setup());
  const key = T.st.props.MASTER_KEY;
  T.asOwner(() => T.ctx.setup());
  assert.equal(T.st.props.MASTER_KEY, key);
  assert.equal(T.st.triggers.length, 3);
  assert.equal(T.tab('Users').filter((r, i) => i > 0 && r[2] === 'super').length, 1);
  // refuses to make a new key over existing data
  delete T.st.props.MASTER_KEY;
  assert.throws(() => T.asOwner(() => T.ctx.setup()), /MASTER_KEY is missing but data exists/);
});

// ---------------------------------------------------------------- 2. every route needs a session and the right role
const ROLE_ROUTES = {
  user: ['me', 'logout', 'changePassword', 'setTheme', 'myHome', 'requestProfileChange', 'cancelProfileRequest', 'startQuiz', 'submitQuiz', 'review'],
  trainer: ['me', 'logout', 'changePassword', 'setTheme', 'myHome', 'requestProfileChange', 'cancelProfileRequest', 'startQuiz', 'submitQuiz', 'review', 'trainerHome', 'setFollowUp', 'dayReport'],
  admin: ['me', 'logout', 'changePassword', 'setTheme', 'requestProfileChange', 'cancelProfileRequest', 'listProfileRequests', 'decideProfileRequest', 'setFollowUp', 'dayReport', 'orgDashboard', 'listPeople', 'savePerson', 'importPeople', 'setPersonStatus', 'resetPassword', 'deletePerson', 'exportPerson', 'listQuizzes', 'importQuiz', 'quizDetail', 'setQuizStatus', 'listBatches', 'saveBatch', 'assign', 'talentOptions', 'talentSearch', 'saveShortlist', 'listShortlists', 'deleteShortlist']
};
ROLE_ROUTES.super = ROLE_ROUTES.admin.filter((r) => r !== 'requestProfileChange' && r !== 'cancelProfileRequest').concat(['listOrgs', 'saveOrg', 'createAdmin', 'superDashboard', 'auditLog', 'backupNow']);

test('every route except login refuses a missing or fake session', () => {
  const T = ready();
  const routes = Object.keys(T.ctx.ROUTES_ || {}).length ? Object.keys(T.ctx.ROUTES_) : [...code.matchAll(/^  (\w+): \{/gm)].map((m) => m[1]);
  assert.ok(routes.length > 30);
  for (const r of routes) {
    if (r === 'login') continue;
    assert.equal(T.call(r, {}, undefined).code, 'SIGNED_OUT', r);
    assert.equal(T.call(r, {}, 'x'.repeat(43)).code, 'SIGNED_OUT', r);
  }
});

test('each role is refused every route that is not its own', () => {
  const T = ready();
  const routes = [...code.matchAll(/^  (\w+): \{/gm)].map((m) => m[1]).filter((r) => r !== 'login');
  const who = { user: 'Priya Singh', trainer: 'Neha Sharma', admin: 'Asha Verma', super: 'Sample Super Admin' };
  for (const role of Object.keys(who)) {
    const tok = T.as(who[role]);
    for (const r of routes.filter((x) => x !== 'logout').concat(['logout'])) { // signing out last
      const res = T.call(r, {}, tok);
      if (ROLE_ROUTES[role].indexOf(r) >= 0) assert.notEqual(res.code, 'FORBIDDEN', role + ' should reach ' + r);
      else assert.equal(res.code, 'FORBIDDEN', role + ' must not reach ' + r);
    }
  }
});

// ---------------------------------------------------------------- 3. organizations are walled off
test('an admin cannot read or change another organization, even with a valid id', () => {
  const T = ready();
  const asha = T.as('Asha Verma'), farah = T.as('Farah Ali');
  const peopleA = T.ok('listPeople', {}, asha).people, peopleB = T.ok('listPeople', {}, farah).people;
  assert.ok(peopleA.every((p) => p.email.indexOf('sample.example') > 0));
  assert.ok(!peopleA.some((p) => p.name === 'Lata Kumari'));
  assert.ok(!peopleB.some((p) => p.name === 'Priya Singh'));
  const lata = peopleB.filter((p) => p.name === 'Lata Kumari')[0].id;
  // Asha tries Org B's person, quiz and batch ids
  for (const [r, b] of [['resetPassword', { id: lata, password: 'Another-Long-Pass-1' }], ['setPersonStatus', { id: lata, status: 'paused' }], ['deletePerson', { id: lata }], ['exportPerson', { id: lata }], ['savePerson', { id: lata, person: { firstName: 'X', email: 'x@y.example' } }]]) {
    assert.equal(T.call(r, b, asha).code, 'NOT_FOUND', r);
  }
  const quizB = T.ok('listQuizzes', {}, farah).quizzes[0].id;
  assert.equal(T.call('quizDetail', { id: quizB }, asha).code, 'NOT_FOUND');
  assert.equal(T.call('setQuizStatus', { id: quizB, status: 'archived' }, asha).code, 'NOT_FOUND');
  assert.equal(T.call('assign', { quizId: quizB, userIds: [peopleA[5].id], dueDate: '2099-01-01' }, asha).code, 'NOT_FOUND');
  const quizA = T.ok('listQuizzes', {}, asha).quizzes[0].id;
  assert.match(T.call('assign', { quizId: quizA, userIds: [lata], dueDate: '2099-01-01' }, asha).error, /not in this organization/);
  const batchB = T.ok('listBatches', {}, farah).batches[0].id;
  assert.equal(T.call('assign', { quizId: quizA, batchId: batchB, dueDate: '2099-01-01' }, asha).code, 'NOT_FOUND');
  // admins cannot pick another organization by sending orgId
  const orgB = T.ok('listOrgs', {}, T.as('Sample Super Admin')).orgs.filter((o) => o.name.indexOf('Demo') === 0)[0].id;
  assert.ok(!T.ok('listPeople', { orgId: orgB }, asha).people.some((p) => p.name === 'Lata Kumari'));
  // Org B unchanged
  assert.equal(T.ok('listPeople', {}, farah).people.filter((p) => p.id === lata)[0].status, 'active');
});

test('learners only see and take their own trainings; trainers only see their own learners', () => {
  const T = ready();
  const priya = T.as('Priya Singh'), rohan = T.as('Rohan Das');
  const rohanTask = T.ok('myHome', {}, rohan).assignments.filter((a) => !a.done)[0];
  assert.equal(T.call('startQuiz', { assignmentId: rohanTask.id }, priya).code, 'NOT_FOUND');
  assert.equal(T.call('submitQuiz', { assignmentId: rohanTask.id, attemptId: 't_AAAAAAAAAAAAAAAA', answers: {} }, priya).code, 'NOT_FOUND');
  assert.equal(T.call('review', { assignmentId: rohanTask.id }, priya).code, 'NOT_FOUND');
  const neha = T.as('Neha Sharma'), arjun = T.as('Arjun Mehta');
  const nehaRows = T.ok('trainerHome', {}, neha).rows;
  assert.ok(nehaRows.length > 0 && !nehaRows.some((r) => r.name === 'Rohan Das'));
  assert.equal(T.call('setFollowUp', { assignmentId: rohanTask.id, date: '2099-01-01' }, neha).code, 'NOT_FOUND');
  assert.ok(T.ok('setFollowUp', { assignmentId: rohanTask.id, date: '2099-01-01', note: 'call him' }, arjun));
});

test('the super admin works inside any organization only when they name it', () => {
  const T = ready();
  const sup = T.as('Sample Super Admin');
  assert.equal(T.call('listPeople', {}, sup).code, 'NO_ORG');
  const orgs = T.ok('listOrgs', {}, sup).orgs;
  assert.equal(orgs.length, 2);
  const a = T.ok('listPeople', { orgId: orgs[0].id }, sup).people, b = T.ok('listPeople', { orgId: orgs[1].id }, sup).people;
  assert.ok(a.length && b.length && !a.some((p) => b.some((q) => q.id === p.id)));
  const dash = T.ok('superDashboard', {}, sup);
  assert.equal(dash.kpis.orgs, 2);
  assert.deepEqual(dash.byQuiz, []);
});

// ---------------------------------------------------------------- 5. what the Sheet holds
test('a dump of the Sheet holds no names, emails, phones, passwords, notes or tokens', () => {
  const T = ready();
  const tok = T.as('Asha Verma');
  T.ok('saveShortlist', { name: 'Secret shortlist name', role: 'Lead', userIds: [T.ok('listPeople', {}, tok).people[4].id] }, tok);
  const ss = T.G.SpreadsheetApp.openById(T.st.props.SHEET_ID);
  const dump = JSON.stringify(ss.getSheets().map((s) => s._data));
  for (const a of T.sample.accounts) {
    assert.ok(dump.indexOf(a.email) < 0, a.email);
    assert.ok(dump.indexOf(a.phone) < 0, a.phone);
    assert.ok(dump.indexOf(a.name) < 0, a.name);
  }
  for (const s of [T.pw, tok, 'Secret shortlist name', 'Phone call: will finish', 'Sample Skills Mission', T.st.props.MASTER_KEY]) assert.ok(dump.indexOf(s) < 0, s);
  assert.ok(dump.indexOf('#FORMULA') < 0 && !/"formula"/.test(dump));
});

test('an encrypted value moved to another row does not decrypt', () => {
  const T = ready();
  const users = T.tab('Users');
  const col = users[0].indexOf('profileEnc');
  users[3][col] = users[4][col]; // paste one person's profile over another
  assert.throws(() => T.ctx.open_(users[3][col], 'Users|' + users[3][0]));
  assert.doesNotThrow(() => T.ctx.open_(users[4][col], 'Users|' + users[4][0]));
});

test('text that looks like a formula is stored as text', () => {
  const T = ready();
  const tok = T.as('Asha Verma');
  const id = T.ok('savePerson', { role: 'user', password: 'Starting-Pass-123', person: { firstName: '=HYPERLINK("x")', lastName: '+1', email: 'f@formula.example', jobRole: '@role', skills: '-sum' } }, tok).id;
  T.ok('importQuiz', { title: '=EVIL()', questions: [{ text: '=1+1', a: '+2', b: '-3', c: '@4', d: '5', correct: 'A' }], publish: true }, tok);
  const dump = JSON.stringify(T.G.SpreadsheetApp.openById(T.st.props.SHEET_ID).getSheets().map((s) => s._data));
  assert.ok(!/"formula"/.test(dump));
  const p = T.ok('listPeople', {}, tok).people.filter((x) => x.id === id)[0];
  assert.equal(p.firstName, '=HYPERLINK("x")');
  const q = T.ok('listQuizzes', {}, tok).quizzes.filter((x) => x.title === '=EVIL()')[0];
  assert.equal(T.ok('quizDetail', { id: q.id }, tok).questions[0].options[1], '-3');
});

// ---------------------------------------------------------------- 6. crypto matches Node
test('hmac, scrypt and sha256 match Node, and text survives a round trip', () => {
  const T = load();
  const N = T.ctx.Noble, u = T.ctx.utf8_;
  const key = Buffer.from('k3y'), msg = 'héllo wörld 🚀 नमस्ते';
  assert.equal(Buffer.from(N.hmac(N.sha256, new Uint8Array(key), u(msg))).toString('hex'), nodeCrypto.createHmac('sha256', key).update(msg).digest('hex'));
  assert.equal(Buffer.from(N.sha256(u(msg))).toString('hex'), nodeCrypto.createHash('sha256').update(msg).digest('hex'));
  const s1 = Buffer.from(N.scrypt(u('pw'), u('salt'), { N: 1024, r: 8, p: 1, dkLen: 32 })).toString('hex');
  assert.equal(s1, nodeCrypto.scryptSync('pw', 'salt', 32, { N: 1024, r: 8, p: 1 }).toString('hex'));
  assert.equal(T.ctx.text_(u(msg)), msg);
  T.st.props.MASTER_KEY = T.ctx.b64_(new Uint8Array(32).fill(7));
  T.ctx.reset_();
  const sealed = T.ctx.seal_({ name: msg }, 'Users|u_x');
  assert.equal(T.ctx.open_(sealed, 'Users|u_x').name, msg);
  assert.equal(typeof T.ctx.TextEncoder, 'undefined');
});

// ---------------------------------------------------------------- 7. accounts
test('sign-in by email or by phone in any format, with the same answer for unknown accounts', () => {
  const T = ready();
  const a = T.sample.accounts.filter((x) => x.name === 'Priya Singh')[0];
  assert.ok(T.login(a.email.toUpperCase(), T.pw));
  assert.ok(T.login('+91 ' + a.phone.slice(0, 5) + ' ' + a.phone.slice(5), T.pw));
  const unknown = T.call('login', { id: 'nobody@x.example', password: 'whatever-long' });
  const wrong = T.call('login', { id: 'rohan.das@sample.example', password: 'whatever-long' });
  assert.equal(unknown.error, wrong.error);
});

test('lockout after five wrong passwords', () => {
  const T = ready();
  const e = T.acct('Meera Joshi');
  for (let i = 0; i < 5; i++) assert.equal(T.call('login', { id: e, password: 'wrong-password-' + i }).code, 'NO_MATCH');
  assert.equal(T.call('login', { id: e, password: T.pw }).code, 'SLOW_DOWN');
});

test('a starting password must be changed first, and expires after 7 days', () => {
  const T = ready();
  const tok = T.as('Kavya Iyer');
  assert.equal(T.call('myHome', {}, tok).code, 'MUST_CHANGE');
  assert.ok(T.ok('me', {}, tok).mustChange);
  assert.match(T.call('changePassword', { current: T.pw, next: 'short' }, tok).error, /10 characters/);
  assert.match(T.call('changePassword', { current: T.pw, next: 'password123' }, tok).error, /easy to guess/);
  assert.match(T.call('changePassword', { current: 'wrong', next: 'My own long pass 1' }, tok).error, /not right/);
  T.ok('changePassword', { current: T.pw, next: 'My own long pass 1' }, tok);
  assert.ok(T.ok('myHome', {}, tok).assignments.length);
  assert.equal(T.call('login', { id: T.acct('Kavya Iyer'), password: T.pw }).code, 'NO_MATCH');
  // expiry
  const asha = T.as('Asha Verma');
  const id = T.ok('savePerson', { role: 'user', password: 'Fresh-Start-2026', person: { firstName: 'Old', email: 'old@new.example' } }, asha).id;
  const users = T.tab('Users'), row = users.filter((r) => r[0] === id)[0];
  const p = T.ctx.open_(row[10], 'Users|' + id); p.tempSetOn = '2020-01-01'; row[10] = T.ctx.seal_(p, 'Users|' + id);
  assert.equal(T.call('login', { id: 'old@new.example', password: 'Fresh-Start-2026' }).code, 'EXPIRED');
});

test('paused accounts and paused organizations are signed out; resets end every session', () => {
  const T = ready();
  const asha = T.as('Asha Verma'), priya = T.as('Priya Singh');
  const id = T.ok('listPeople', {}, asha).people.filter((p) => p.name === 'Priya Singh')[0].id;
  T.ok('setPersonStatus', { id, status: 'paused' }, asha);
  assert.equal(T.call('myHome', {}, priya).code, 'SIGNED_OUT');
  assert.equal(T.call('login', { id: T.acct('Priya Singh'), password: T.pw }).code, 'NO_MATCH');
  T.ok('setPersonStatus', { id, status: 'active' }, asha);
  const p2 = T.as('Priya Singh');
  T.ok('resetPassword', { id, password: 'Brand-New-Start-9' }, asha);
  assert.equal(T.call('myHome', {}, p2).code, 'SIGNED_OUT');
  const p3 = T.login(T.acct('Priya Singh'), 'Brand-New-Start-9');
  assert.equal(T.call('myHome', {}, p3).code, 'MUST_CHANGE');
  // pausing an organization
  const sup = T.as('Sample Super Admin'), org = T.ok('listOrgs', {}, sup).orgs.filter((o) => o.name.indexOf('Sample') === 0)[0];
  T.ok('saveOrg', { id: org.id, name: org.name, status: 'paused' }, sup);
  assert.equal(T.call('listPeople', {}, asha).code, 'SIGNED_OUT');
});

test('nobody can read a password; an admin cannot reset their own or pause themselves', () => {
  const T = ready();
  const asha = T.as('Asha Verma');
  const ppl = T.ok('listPeople', {}, asha).people;
  assert.ok(ppl.every((p) => !('pw' in p) && !('password' in p)));
  const me = T.ok('me', {}, asha);
  assert.equal(T.call('setPersonStatus', { id: me.id, status: 'paused' }, asha).code, 'NOT_FOUND'); // admins are not in the people list
  const sup = T.as('Sample Super Admin');
  const supMe = T.ok('me', {}, sup);
  assert.match(T.call('setPersonStatus', { id: supMe.id, status: 'paused', orgId: T.ok('listOrgs', {}, sup).orgs[0].id }, sup).error, /not found/i);
});

test('export and erase a person', () => {
  const T = ready();
  const asha = T.as('Asha Verma');
  const p = T.ok('listPeople', {}, asha).people.filter((x) => x.name === 'Anjali Nair')[0];
  const data = T.ok('exportPerson', { id: p.id }, asha);
  assert.equal(data.person.firstName, 'Anjali');
  assert.ok(data.trainings.length && data.attempts.length);
  T.ok('deletePerson', { id: p.id }, asha);
  const dump = JSON.stringify(T.G.SpreadsheetApp.openById(T.st.props.SHEET_ID).getSheets().map((s) => s._data));
  assert.ok(dump.indexOf(p.id) < 0, 'id is gone from every tab, including batches and the activity log');
  assert.equal(T.call('login', { id: T.acct('Anjali Nair'), password: T.pw }).code, 'NO_MATCH');
});

// ---------------------------------------------------------------- 8. input checks and repeated sends
test('bad input is refused', () => {
  const T = ready();
  const asha = T.as('Asha Verma');
  assert.equal(T.call('nope', {}, asha).code, 'NOT_FOUND');
  assert.match(JSON.parse(T.ctx.api('me', '[1]', asha)).error, /not readable/);
  assert.match(JSON.parse(T.ctx.api('me', 'x'.repeat(30000), asha)).error, /too much/);
  assert.match(T.call('savePerson', { role: 'user', password: 'Starting-Pass-1', person: { firstName: 'A', email: 'bad' } }, asha).error, /does not look right/);
  assert.match(T.call('savePerson', { role: 'user', password: 'Starting-Pass-1', person: { firstName: 'A' } }, asha).error, /email or a phone/);
  assert.match(T.call('savePerson', { role: 'user', password: 'Starting-Pass-1', person: { firstName: 'A', email: 'a@b.example', education: 'PhD' } }, asha).error, /School, Graduate or Post Graduate/);
  assert.match(T.call('savePerson', { role: 'user', password: 'Starting-Pass-1', person: { firstName: 'A', email: T.acct('Priya Singh') } }, asha).error, /already used/);
  assert.match(T.call('importQuiz', { title: 'T', questions: [{ text: 'Q', a: '1', b: '2', c: '3', d: '4', correct: 'E' }] }, asha).error, /must be A, B, C or D/);
  assert.match(T.call('importQuiz', { title: 'T', questions: [{ text: 'Q', a: '1', b: '', c: '3', d: '4', correct: 'A' }] }, asha).error, /Option B/);
  assert.match(T.call('importQuiz', { title: 'Digital Literacy Basics', questions: [{ text: 'Q', a: '1', b: '2', c: '3', d: '4', correct: 'A' }] }, asha).error, /already exists/);
  const q = T.ok('listQuizzes', {}, asha).quizzes[0];
  assert.match(T.call('assign', { quizId: q.id, userIds: [], dueDate: '2001-01-01' }, asha).error, /past/);
  assert.match(T.call('assign', { quizId: q.id, userIds: [], dueDate: 'soon' }, asha).error, /must be a date/);
  assert.match(T.call('setQuizStatus', { id: q.id, status: 'deleted' }, asha).error, /Choose draft/);
  assert.match(T.call('importPeople', { rows: [{ firstName: 'A', email: 'dup@x.example' }, { firstName: 'B', email: 'dup@x.example' }], password: 'Starting-Pass-1' }, asha).error, /same email or phone/);
});

test('the correct answer never reaches the learner before they finish, and a repeated submit does not count twice', () => {
  const T = ready();
  const rohan = T.as('Rohan Das');
  const a = T.ok('myHome', {}, rohan).assignments.filter((x) => x.status === 'not_started')[0];
  const quiz = T.ok('startQuiz', { assignmentId: a.id }, rohan);
  assert.ok(!JSON.stringify(quiz).match(/"correct"/));
  assert.equal(T.call('review', { assignmentId: a.id }, rohan).code, 'NOT_YET');
  // answer everything right using the Sheet (the owner's view) to check scoring
  const qrows = T.tab('Questions'), head = qrows[0];
  const answers = {}; quiz.questions.forEach((q) => { const r = qrows.filter((x) => x[0] === q.id)[0]; answers[q.id] = r[head.indexOf('correct')]; });
  const attemptId = 't_' + 'B'.repeat(16);
  const r1 = T.ok('submitQuiz', { assignmentId: a.id, attemptId, answers }, rohan);
  assert.equal(r1.pct, 100); assert.ok(r1.passed);
  const r2 = T.ok('submitQuiz', { assignmentId: a.id, attemptId, answers }, rohan);
  assert.deepEqual(r2, r1);
  assert.equal(T.tab('Attempts').filter((r) => r[0] === attemptId).length, 1);
  assert.equal(T.call('submitQuiz', { assignmentId: a.id, attemptId: 't_' + 'C'.repeat(16), answers }, rohan).code, 'DONE');
  const rev = T.ok('review', { assignmentId: a.id }, rohan);
  assert.ok(rev.items.every((i) => i.mine === i.correct));
});

test('tries run out, and answers that are not A to D are ignored', () => {
  const T = ready();
  const deepak = T.as('Deepak Yadav');
  const a = T.ok('myHome', {}, deepak).assignments.filter((x) => x.status === 'not_started')[0];
  const quiz = T.ok('startQuiz', { assignmentId: a.id }, deepak);
  const bad = {}; quiz.questions.forEach((q) => { bad[q.id] = 'Z'; });
  for (let i = 0; i < a.allowed; i++) {
    const r = T.ok('submitQuiz', { assignmentId: a.id, attemptId: 't_' + String(i).repeat(16), answers: bad }, deepak);
    assert.equal(r.score, 0);
  }
  assert.equal(T.call('startQuiz', { assignmentId: a.id }, deepak).code, 'NO_TRIES');
  const home = T.ok('myHome', {}, deepak).assignments.filter((x) => x.id === a.id)[0];
  assert.equal(home.status, 'not_passed');
});

test('assigning twice does not duplicate; a batch assignment reaches every member', () => {
  const T = ready();
  const asha = T.as('Asha Verma');
  const id = T.ok('importQuiz', { title: 'Fire Safety Refresher', passPct: 50, questions: [{ text: 'Q1', a: '1', b: '2', c: '3', d: '4', correct: '2' }, { text: 'Q2', a: 'x', b: 'y', c: 'z', d: 'w', correct: 'w' }], publish: true }, asha).id;
  const detail = T.ok('quizDetail', { id }, asha);
  assert.deepEqual(detail.questions.map((q) => q.correct), ['B', 'D']);
  const batch = T.ok('listBatches', {}, asha).batches[0];
  const r1 = T.ok('assign', { quizId: id, batchId: batch.id, dueDate: '2099-02-01' }, asha);
  assert.equal(r1.added, batch.memberIds.length);
  const r2 = T.ok('assign', { quizId: id, batchId: batch.id, dueDate: '2099-03-01' }, asha);
  assert.equal(r2.added, 0); assert.equal(r2.updated, batch.memberIds.length);
  assert.equal(T.tab('Assignments').filter((r) => r[2] === id).length, batch.memberIds.length);
  assert.ok(T.tab('Assignments').filter((r) => r[2] === id).every((r) => r[7] === '2099-03-01'));
});

test('people upload: one starting password, optional batch column, duplicates refused', () => {
  const T = ready();
  const asha = T.as('Asha Verma');
  const rows = [
    { firstName: 'Ravi', lastName: 'Kumar', phone: '98111 22233', email: 'ravi@up.example', access: 'User', education: 'graduate', skills: 'Welding, Safety', otherTrainings: 'ITI', state: 'Bihar', district: 'Gaya', board: 'State Board', jobRole: 'Welder', batch: 'Gaya Batch' },
    { firstName: 'Sita', lastName: 'Ram', phone: '98111 22234', email: '', access: 'Trainer', education: 'Post Graduate', batch: 'Gaya Batch' }];
  const r = T.ok('importPeople', { rows, password: 'Upload-Start-2026' }, asha);
  assert.equal(r.added, 2); assert.deepEqual(r.batches, ['Gaya Batch']);
  const b = T.ok('listBatches', {}, asha).batches.filter((x) => x.name === 'Gaya Batch')[0];
  assert.equal(b.memberIds.length, 1); assert.equal(b.trainerIds.length, 1);
  const tok = T.login('9811122234', 'Upload-Start-2026');
  assert.equal(T.ok('me', {}, tok).role, 'trainer');
  assert.match(T.call('importPeople', { rows: [rows[0]], password: 'Upload-Start-2026' }, asha).error, /already used/);
});

// ---------------------------------------------------------------- 9. page wiring
test('every data-act and call() in the page has a handler or a route', () => {
  const acts = new Set([...appJs.matchAll(/data-act="([A-Za-z]+)"/g)].map((m) => m[1]));
  const handlerBlock = appJs.split('var ACTS = {')[1].split('\n};')[0];
  const handlers = new Set([...handlerBlock.matchAll(/^  ([A-Za-z]+): function/gm)].map((m) => m[1]));
  for (const a of acts) assert.ok(handlers.has(a), 'no handler for data-act ' + a);
  const routes = new Set([...code.matchAll(/^  (\w+): \{/gm)].map((m) => m[1]));
  const calls = new Set([...appJs.matchAll(/call\('([A-Za-z]+)'/g)].map((m) => m[1]));
  for (const c of calls) assert.ok(routes.has(c), 'no route for call ' + c);
  const forms = new Set([...appJs.matchAll(/data-form="([A-Za-z]+)"/g)].map((m) => m[1]));
  const formBlock = appJs.split('var FORMS = {')[1].split('\n};')[0];
  for (const f of forms) assert.ok(new RegExp('^  ' + f + ': function', 'm').test(formBlock), 'no handler for form ' + f);
  for (const t of Object.keys({ home: 1, tdash: 1, report: 1, dash: 1, people: 1, quizzes: 1, batches: 1, assign: 1, talent: 1, overview: 1, audit: 1, profile: 1 })) assert.ok(appJs.indexOf(t + ': view') >= 0, 'view ' + t);
  assert.ok(page.indexOf('<?') < 0);
  assert.ok(!/innerHTML\s*=\s*[^;]*\+\s*(?!esc\()[a-z]+\.(name|title|text|email)\b/.test(appJs), 'user text goes through esc()');
});

// ---------------------------------------------------------------- 10. themes
function lum(hex) { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }
function contrast(a, b) { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
test('every theme meets 4.5:1 text contrast', () => {
  const T = load();
  for (const t of T.ctx.validThemes_()) {
    for (const [fg, bg] of [['text', 'background'], ['text', 'surface'], ['text', 'raised'], ['muted', 'surface'], ['muted', 'background'], ['accentText', 'accent'], ['text', 'accentSoft']]) {
      assert.ok(contrast(t[fg], t[bg]) >= 4.5, t.id + ' ' + fg + ' on ' + bg + ' = ' + contrast(t[fg], t[bg]).toFixed(2));
    }
    assert.ok(contrast(t.accent, t.surface) >= 3, t.id + ' accent as text/links on surface');
  }
});
test('broken theme blocks are skipped; locking a theme touches nothing else', () => {
  const T = ready();
  T.ctx.THEMES.push({ id: 'Bad Id', background: '#fff' }, { id: 'passport' }, { id: 'ok-new', background: 'red' });
  assert.equal(JSON.stringify(T.ctx.validThemes_().map((t) => t.id)), JSON.stringify(['passport', 'chalkboard', 'monsoon']));
  const tok = T.as('Priya Singh');
  const before = JSON.stringify(T.tab('Assignments'));
  T.ok('setTheme', { theme: 'monsoon' }, tok);
  assert.equal(T.ok('me', {}, tok).theme, 'monsoon');
  assert.equal(JSON.stringify(T.tab('Assignments')), before);
  assert.match(T.call('setTheme', { theme: '<script>' }, tok).error, /not valid/);
});

// ---------------------------------------------------------------- 11. the app's own rules
test('status rules, reminders every 3 days and deadlines', () => {
  const T = load(), c = T.ctx;
  assert.equal(c.progressOf({ status: 'completed', attempts: 1 }, 2, '2026-12-28').key, 'completed');
  assert.equal(c.progressOf({ status: 'assigned', attempts: 0, dueDate: '2026-12-27' }, 2, '2026-12-28').key, 'overdue');
  assert.equal(c.progressOf({ status: 'assigned', attempts: 1, dueDate: '2026-12-30' }, 2, '2026-12-28').key, 'retry');
  assert.equal(c.progressOf({ status: 'assigned', attempts: 2, dueDate: '2026-12-30' }, 2, '2026-12-28').key, 'not_passed');
  assert.equal(c.reminderDue({ status: 'assigned', dueDate: '2027-01-30', assignedOn: '2026-12-26' }, '2026-12-28', 3), false);
  assert.equal(c.reminderDue({ status: 'assigned', dueDate: '2027-01-30', assignedOn: '2026-12-25' }, '2026-12-28', 3), true);
  assert.equal(c.reminderDue({ status: 'assigned', dueDate: '2027-01-30', assignedOn: '2026-12-01', lastReminder: '2026-12-27' }, '2026-12-28', 3), false);
  assert.equal(c.addDays('2026-12-30', 3), '2027-01-02');
  assert.equal(c.daysBetween('2026-12-30', '2027-01-02'), 3);
});

test('reminders: sample addresses never get mail, real ones do, and the daily quota is respected', () => {
  const T = ready();
  const asha = T.as('Asha Verma');
  const id = T.ok('savePerson', { role: 'user', password: 'Starting-Pass-77', person: { firstName: 'Real', email: 'real.person@gmail.com' } }, asha).id;
  const q = T.ok('listQuizzes', {}, asha).quizzes[0];
  T.ok('assign', { quizId: q.id, userIds: [id], dueDate: '2099-01-01' }, asha);
  const rows = T.tab('Assignments'), row = rows.filter((r) => r[3] === id)[0];
  row[6] = '2020-01-01'; // assigned long ago, so a reminder is due
  const r = T.asOwner(() => T.ctx.morning());
  assert.equal(r.emailed, 1);
  assert.equal(T.st.mail.length, 1);
  assert.equal(T.st.mail[0].to, 'real.person@gmail.com');
  assert.match(T.st.mail[0].subject, /^\[TEST\]/);
  assert.ok(T.st.mail.every((m) => !/\.example$/.test(m.to)));
  // a second run the same day sends nothing
  T.asOwner(() => T.ctx.morning());
  assert.equal(T.st.mail.length, 1);
});

test('nightly: reports, a backup copy in the backup folder, and expired sessions removed', () => {
  const T = ready();
  const asha = T.as('Asha Verma');
  T.ok('savePerson', { role: 'trainer', password: 'Starting-Pass-78', person: { firstName: 'Tara', email: 'tara.trainer@gmail.com' } }, asha);
  T.tab('Sessions').push(['s_old', 'u_x', '2000-01-01T00:00:00Z', '2000-01-01T00:00:00Z']);
  const out = T.asOwner(() => T.ctx.nightly());
  assert.match(out.backup, /backup .* \(daily\)$/);
  const folder = T.st.folders[T.st.props.BACKUP_FOLDER_ID];
  assert.equal(folder.files.length, 1);
  assert.ok(!T.tab('Sessions').some((r) => r[0] === 's_old'));
  // after-deadline backup runs only when a deadline ended yesterday, and only once
  const rows = T.tab('Assignments'); rows[1][7] = T.ctx.addDays(T.ctx.today_(), -1);
  assert.match(T.asOwner(() => T.ctx.afterDeadline()), /after deadline/);
  assert.equal(T.asOwner(() => T.ctx.afterDeadline()), 'already done');
  assert.equal(folder.files.length, 2);
});

test('talent search ranks people who completed the chosen trainings', () => {
  const T = ready();
  const asha = T.as('Asha Verma');
  const opts = T.ok('talentOptions', {}, asha);
  assert.ok(opts.trainings.indexOf('First Aid Basics') >= 0);
  const all = T.ok('talentSearch', { trainings: ['Digital Literacy Basics', 'Customer Service Essentials'], mode: 'all' }, asha);
  assert.equal(all.results.map((r) => r.name).sort().join(), 'Anjali Nair,Meera Joshi,Priya Singh');
  const any = T.ok('talentSearch', { trainings: ['Digital Literacy Basics', 'First Aid Basics'], mode: 'any' }, asha);
  assert.equal(any.results[0].name, 'Priya Singh');
  const pg = T.ok('talentSearch', { trainings: [], education: 'Post Graduate' }, asha);
  assert.ok(pg.results.every((r) => r.education === 'Post Graduate'));
  const skill = T.ok('talentSearch', { trainings: [], skill: 'excel', state: 'Madhya Pradesh' }, asha);
  assert.equal(skill.results.map((r) => r.name).sort().join(), 'Anjali Nair,Priya Singh');
  T.ok('saveShortlist', { name: 'Team leads', role: 'Team leader', userIds: all.results.slice(0, 2).map((r) => r.id), criteria: { trainings: ['Digital Literacy Basics'], mode: 'all' } }, asha);
  const sl = T.ok('listShortlists', {}, asha).shortlists;
  assert.equal(sl[0].people.length, 2);
  assert.equal(T.ok('listShortlists', {}, T.as('Farah Ali')).shortlists.length, 0);
});

test('dashboards add up', () => {
  const T = ready();
  const d = T.ok('orgDashboard', {}, T.as('Asha Verma'));
  const sum = Object.values(d.split).reduce((a, b) => a + b, 0);
  assert.equal(sum, d.kpis.assigned);
  assert.equal(d.trend.length, 14);
  assert.ok(d.trend.reduce((a, t) => a + t.completed, 0) > 0);
  assert.equal(d.byQuiz.length, 3);
  const t = T.ok('trainerHome', {}, T.as('Neha Sharma'));
  assert.ok(t.kpis.followUpsDue >= 0 && t.rows.every((r) => r.name));
  const rep = T.ok('dayReport', {}, T.as('Arjun Mehta'));
  assert.ok(rep.followUps.some((x) => x.name === 'Imran Khan'));
});

test('sample data comes out cleanly and production refuses it', () => {
  const T = ready();
  assert.throws(() => T.asOwner(() => T.ctx.markAsProduction()), /Sample data is still here/);
  const asha = T.as('Asha Verma');
  T.asOwner(() => T.ctx.removeSampleData());
  for (const tab of ['Orgs', 'Users', 'Quizzes', 'Questions', 'Batches', 'Assignments', 'Attempts', 'Shortlists', 'ProfileRequests']) {
    const rows = T.tab(tab).slice(1).filter((r) => r.some((c) => c !== ''));
    assert.equal(rows.filter((r) => tab === 'Users' ? r[2] !== 'super' : true).length, 0, tab + ' still has rows');
  }
  assert.equal(T.call('me', {}, asha).code, 'SIGNED_OUT');
  T.asOwner(() => T.ctx.markAsProduction());
  assert.equal(T.st.props.ENV, 'production');
  assert.throws(() => T.asOwner(() => T.ctx.addSampleData()), /production portal/);
});

test('doGet fills the page with valid themes and settings, with < escaped', () => {
  const T = ready();
  T.st.page = page;
  T.ctx.THEMES.push({ id: 'x', name: '</script><b>', background: '#ffffff' });
  const html = T.ctx.doGet().getContent();
  assert.ok(html.indexOf('/*__THEMES__*/') < 0 && html.indexOf('/*__CONFIG__*/') < 0);
  assert.ok(html.indexOf('"id":"passport"') > 0 && html.indexOf('"env":"test"') > 0);
  assert.ok(html.indexOf('</script><b>') < 0);
});

test('each kind of account signs in only on its own page', () => {
  const T = ready();
  const pages = { 'Asha Verma': 'admin', 'Sample Super Admin': 'super', 'Neha Sharma': 'user', 'Priya Singh': 'user' };
  for (const [name, own] of Object.entries(pages)) {
    for (const portal of ['user', 'admin', 'super']) {
      const r = T.call('login', { id: T.acct(name), password: T.pw, portal });
      if (portal === own) assert.ok(r.ok, name + ' on ' + portal);
      else assert.equal(r.code, 'WRONG_PAGE', name + ' on ' + portal);
    }
  }
  // a wrong password on the wrong page gives the ordinary answer, so the page check reveals nothing
  assert.equal(T.call('login', { id: T.acct('Asha Verma'), password: 'not-the-password', portal: 'user' }).code, 'NO_MATCH');
  assert.equal(T.call('login', { id: T.acct('Asha Verma'), password: T.pw, portal: 'nonsense' }).code, 'WRONG_PAGE'); // unknown pages count as the main page
});

test('the owner can give the super admin a new starting password', () => {
  const T = ready();
  const email = T.asOwner(() => T.ctx.resetSuperAdmin());
  assert.equal(email, 'owner@test.example');
  assert.equal(T.call('login', { id: email, password: 'wrong-password-x', portal: 'super' }).code, 'NO_MATCH');
});

test('doGet tells the page which sign-in page it is', () => {
  const T = ready();
  T.st.page = page;
  assert.ok(T.ctx.doGet({ parameter: { page: 'super' } }).getContent().indexOf('"page":"super"') > 0);
  assert.ok(T.ctx.doGet({ parameter: { page: '<x>' } }).getContent().indexOf('"page":"user"') > 0);
  assert.ok(T.ctx.doGet().getContent().indexOf('"page":"user"') > 0);
});

test('profile changes wait for an admin; the training history keeps the name it was earned with', () => {
  const T = ready();
  const priya = T.as('Priya Singh'), asha = T.as('Asha Verma'), farah = T.as('Farah Ali'), neha = T.as('Neha Sharma');
  const before = T.ok('myHome', {}, priya).history;
  assert.equal(before.length, 3);
  assert.ok(before.every((h) => h.earnedAs === 'Priya Singh'));
  assert.match(T.call('requestProfileChange', { changes: {} }, priya).error, /Nothing has changed/);
  assert.match(T.call('requestProfileChange', { changes: { email: T.acct('Rohan Das') } }, priya).error, /already used/);
  T.ok('requestProfileChange', { changes: { lastName: 'Singh Rathore', district: 'Sehore', skills: 'MS Excel, Data entry, Tally' }, note: 'Married name' }, priya);
  // nothing changes until approved
  assert.equal(T.ok('me', {}, priya).lastName, 'Singh');
  assert.equal(T.ok('me', {}, priya).request.status, 'pending');
  // other organizations and trainers cannot see or decide it
  assert.equal(T.ok('listProfileRequests', {}, farah).requests.length, 0);
  assert.equal(T.call('listProfileRequests', {}, neha).code, 'FORBIDDEN');
  const reqs = T.ok('listProfileRequests', {}, asha).requests.filter((x) => x.name === 'Priya Singh');
  assert.equal(reqs.length, 1); assert.equal(reqs[0].name, 'Priya Singh'); assert.equal(reqs[0].before.lastName, 'Singh');
  assert.equal(T.call('decideProfileRequest', { id: reqs[0].id, approve: true }, farah).code, 'NOT_FOUND');
  T.ok('decideProfileRequest', { id: reqs[0].id, approve: true }, asha);
  assert.equal(T.call('decideProfileRequest', { id: reqs[0].id, approve: true }, asha).code, 'NOT_FOUND'); // only once
  const me = T.ok('me', {}, priya);
  assert.equal(me.lastName, 'Singh Rathore'); assert.equal(me.profile.district, 'Sehore');
  assert.equal(me.nameHistory[0].name, 'Priya Singh');
  const after = T.ok('myHome', {}, priya).history;
  assert.equal(after.length, 3);
  assert.ok(after.every((h) => h.earnedAs === 'Priya Singh'), 'old trainings stay under the old name');
  // talent search and people list use the new name; the old one is kept as an earlier name
  const p = T.ok('listPeople', {}, asha).people.filter((x) => x.firstName === 'Priya')[0];
  assert.equal(p.name, 'Priya Singh Rathore'); assert.equal(p.previousNames[0].name, 'Priya Singh'); assert.equal(p.history.length, 3);
  // the new name and old name are not readable in the Sheet
  const dump = JSON.stringify(T.G.SpreadsheetApp.openById(T.st.props.SHEET_ID).getSheets().map((x) => x._data));
  assert.ok(dump.indexOf('Rathore') < 0 && dump.indexOf('Married name') < 0);
});

test('a turned-down change shows its reason; an email change moves the sign-in', () => {
  const T = ready();
  const rohan = T.as('Rohan Das'), arjunAdmin = T.as('Vikram Rao');
  T.ok('requestProfileChange', { changes: { firstName: 'Ro' } }, rohan);
  T.ok('requestProfileChange', { changes: { email: 'rohan.new@sample.example' } }, rohan); // replaces the waiting one
  const reqs = T.ok('listProfileRequests', {}, arjunAdmin).requests.filter((x) => x.name === 'Rohan Das');
  assert.equal(reqs.length, 1); assert.deepEqual(Object.keys(reqs[0].changes), ['email']);
  T.ok('decideProfileRequest', { id: reqs[0].id, approve: false, reason: 'Use your work email' }, arjunAdmin);
  assert.equal(T.ok('me', {}, rohan).request.reason, 'Use your work email');
  T.ok('requestProfileChange', { changes: { email: 'rohan.work@sample.example' } }, rohan);
  T.ok('decideProfileRequest', { id: T.ok('listProfileRequests', {}, arjunAdmin).requests.filter((x) => x.name === 'Rohan Das')[0].id, approve: true }, arjunAdmin);
  assert.equal(T.call('login', { id: T.acct('Rohan Das'), password: T.pw }).code, 'NO_MATCH');
  assert.ok(T.login('rohan.work@sample.example', T.pw));
  // cancel
  T.ok('requestProfileChange', { changes: { board: 'CBSE' } }, rohan);
  T.ok('cancelProfileRequest', {}, rohan);
  assert.equal(T.ok('listProfileRequests', {}, arjunAdmin).requests.filter((x) => x.name === 'Rohan Das').length, 0);
});

test("an admin's own change needs the super admin", () => {
  const T = ready();
  const asha = T.as('Asha Verma'), vikram = T.as('Vikram Rao'), sup = T.as('Sample Super Admin');
  T.ok('requestProfileChange', { changes: { jobRole: 'Programme head' } }, asha);
  assert.equal(T.ok('listProfileRequests', {}, vikram).requests.filter((x) => x.name === 'Asha Verma').length, 0, 'another admin cannot approve it');
  const org = T.ok('listOrgs', {}, sup).orgs.filter((o) => o.name.indexOf('Sample') === 0)[0];
  assert.equal(org.pendingAdminChanges, 1);
  const r = T.ok('listProfileRequests', { orgId: org.id }, sup).requests.filter((x) => x.name === 'Asha Verma');
  assert.equal(r.length, 1);
  T.ok('decideProfileRequest', { id: r[0].id, approve: true, orgId: org.id }, sup);
  assert.equal(T.ok('me', {}, asha).profile.jobRole, 'Programme head');
});
