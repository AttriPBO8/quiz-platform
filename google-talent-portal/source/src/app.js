// Skill Passport page. One state object, one render(), one delegated click handler.
/* global THEMES, CONFIG, ClientLib, ROLE_NAMES, EDUCATION, daysBetween, addDays, percent, google */
var S = { token: '', me: null, tab: '', data: {}, orgId: '', orgs: [], loading: false, quiz: null, filter: 'all', themeTry: '' };

// ---------------------------------------------------------------- small helpers
function esc(v) { return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
function $(sel, root) { return (root || document).querySelector(sel); }
function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
function today() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
function store(kind) { try { var s = window[kind]; s.setItem('sp.t', '1'); s.removeItem('sp.t'); return s; } catch (e) { return null; } }
function sget(k) { var a = store('localStorage'), b = store('sessionStorage'); try { return (b && b.getItem(k)) || (a && a.getItem(k)) || ''; } catch (e) { return ''; } }
function sset(k, v, remember) { var s = store(remember ? 'localStorage' : 'sessionStorage'); try { if (s) { if (v === null) s.removeItem(k); else s.setItem(k, v); } } catch (e) { /* storage blocked */ } }
function lget(k) { var a = store('localStorage'); try { return a ? a.getItem(k) || '' : ''; } catch (e) { return ''; } }
function lset(k, v) { var a = store('localStorage'); try { if (a) { if (v === null) a.removeItem(k); else a.setItem(k, v); } } catch (e) { /* storage blocked */ } }
var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function fdate(d) { if (!d) return ''; var p = String(d).slice(0, 10).split('-'); return +p[2] + ' ' + MONTHS[+p[1] - 1] + ' ' + p[0]; }
function fshort(d) { var p = String(d).split('-'); return +p[2] + ' ' + MONTHS[+p[1] - 1]; }
function pct(v) { return v === null || v === undefined || v === '' ? '–' : (Math.round(v * 10) / 10) + '%'; }
function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
function dueText(d) { if (d === null || d === undefined) return 'No target date'; if (d < 0) return 'Was due ' + plural(-d, 'day') + ' ago'; if (d === 0) return 'Due today'; if (d === 1) return 'Due tomorrow'; return 'Due in ' + plural(d, 'day'); }
function genPassword() {
  var abc = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789', b = new Uint8Array(12), s = '';
  (window.crypto || window.msCrypto).getRandomValues(b);
  for (var i = 0; i < 12; i++) s += abc[b[i] % abc.length];
  return s.slice(0, 4) + '-' + s.slice(4, 8) + '-' + s.slice(8);
}
function randomId(prefix) { var b = new Uint8Array(12), a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_', s = ''; window.crypto.getRandomValues(b); for (var i = 0; i < 16; i++) s += a[(b[i % 12] + i * 7) % 64]; return prefix + s; }

// ---------------------------------------------------------------- server calls
function call(action, data) {
  var body = Object.assign({ today: today() }, data || {});
  if (S.me && S.me.role === 'super' && S.orgId && body.orgId === undefined) body.orgId = S.orgId;
  return new Promise(function (ok, bad) {
    google.script.run
      .withSuccessHandler(function (s) {
        var r = JSON.parse(s); if (r.ok) return ok(r.data);
        var e = new Error(r.error); e.code = r.code;
        if (r.code === 'SIGNED_OUT') { signOutLocal(); toast(r.error, true); }
        if (r.code === 'MUST_CHANGE' && S.me) { S.me.mustChange = true; render(); }
        bad(e);
      })
      .withFailureHandler(function () { var e = new Error('No connection to the server. Check your internet and try again.'); e.code = 'NETWORK'; bad(e); })
      .api(action, JSON.stringify(body), S.token);
  });
}
function toast(text, err, actionLabel, act) {
  var box = $('#toast'), el = document.createElement('div');
  el.className = 'msg' + (err ? ' err' : ''); el.setAttribute('role', err ? 'alert' : 'status');
  el.innerHTML = '<span>' + esc(text) + '</span>' + (actionLabel ? '<button class="sm" type="button">' + esc(actionLabel) + '</button>' : '');
  if (actionLabel) el.querySelector('button').onclick = function () { el.remove(); act(); };
  box.appendChild(el); setTimeout(function () { el.remove(); }, err ? 7000 : 4000);
}
function fail(e) { if (e && e.code !== 'SIGNED_OUT' && e.code !== 'MUST_CHANGE') toast(e.message || String(e), true); }

// ---------------------------------------------------------------- themes
function applyTheme(id) {
  var list = THEMES.length ? THEMES : [{ id: 'passport', name: 'Passport' }], t = list.filter(function (x) { return x.id === id; })[0];
  if (!t) { // random, never the same twice in a row on this device
    var pool = list.filter(function (x) { return x.random !== false; }), last = lget('sp.lastTheme');
    if (pool.length > 1) pool = pool.filter(function (x) { return x.id !== last; });
    t = pool[Math.floor(Math.random() * pool.length)] || list[0];
  }
  lset('sp.lastTheme', t.id);
  var map = { background: '--bg', surface: '--surface', raised: '--raised', text: '--text', muted: '--muted', line: '--line', accent: '--accent', accentText: '--accent-text', accentSoft: '--accent-soft', stamp: '--stamp', focus: '--focus' };
  var root = document.documentElement;
  Object.keys(map).forEach(function (k) { if (t[k]) root.style.setProperty(map[k], t[k]); else root.style.removeProperty(map[k]); });
  root.setAttribute('data-dark', t.dark ? '1' : '0');
  S.themeNow = t.id;
}
function applyCalm() { document.documentElement.setAttribute('data-calm', lget('sp.calm') === '1' ? '1' : '0'); }

// ---------------------------------------------------------------- tabs per role
var TABS = {
  user: [['home', 'My passport'], ['profile', 'Profile']],
  trainer: [['tdash', 'My learners'], ['report', 'Day report'], ['home', 'My passport'], ['profile', 'Profile']],
  admin: [['dash', 'Dashboard'], ['people', 'People'], ['quizzes', 'Quizzes'], ['batches', 'Batches'], ['assign', 'Assign'], ['talent', 'Talent'], ['report', 'Day report'], ['profile', 'Profile']],
  super: [['overview', 'Overview'], ['dash', 'Dashboard'], ['people', 'People'], ['quizzes', 'Quizzes'], ['batches', 'Batches'], ['assign', 'Assign'], ['talent', 'Talent'], ['report', 'Day report'], ['audit', 'Activity'], ['profile', 'Profile']]
};
var ORG_TABS = ['dash', 'people', 'quizzes', 'batches', 'assign', 'talent', 'report'];
function tabsFor() { var t = TABS[S.me.role] || []; if (S.me.role === 'super' && !S.orgId) t = t.filter(function (x) { return ORG_TABS.indexOf(x[0]) < 0; }); return t; }

// ---------------------------------------------------------------- start
function boot() {
  applyCalm();
  S.token = sget('sp.token');
  applyTheme('');
  if (!S.token) return render();
  call('me').then(function (me) { S.me = me; applyTheme(me.theme); go(firstTab()); }).catch(function (e) { signOutLocal(); render(); if (e.code !== 'SIGNED_OUT') fail(e); });
}
function firstTab() { return tabsFor()[0][0]; }
function signOutLocal() { sset('sp.token', null, true); sset('sp.token', null, false); S.token = ''; S.me = null; S.data = {}; S.orgId = ''; S.quiz = null; render(); }
function go(tab) {
  S.tab = tab; S.quiz = null; S.loading = true; render();
  var loader = LOADERS[tab];
  if (!loader) { S.loading = false; return render(); }
  loader().then(function () { S.loading = false; render(); }).catch(function (e) { S.loading = false; render(); fail(e); });
  try { window.scrollTo(0, 0); } catch (e) { /* ignore */ }
}
function reload() { go(S.tab); }

var LOADERS = {
  home: function () { return call('myHome').then(function (d) { S.data.home = d; }); },
  tdash: function () { return call('trainerHome').then(function (d) { S.data.tdash = d; }); },
  report: function () { return call('dayReport').then(function (d) { S.data.report = d; }); },
  dash: function () { return call('orgDashboard').then(function (d) { S.data.dash = d; }); },
  people: function () { return Promise.all([call('listPeople'), call('listBatches'), call('listProfileRequests')]).then(function (r) { S.data.people = r[0].people; S.data.batches = r[1].batches; S.data.requests = r[2].requests; }); },
  quizzes: function () { return call('listQuizzes').then(function (d) { S.data.quizzes = d.quizzes; }); },
  batches: function () { return Promise.all([call('listPeople'), call('listBatches')]).then(function (r) { S.data.people = r[0].people; S.data.batches = r[1].batches; }); },
  assign: function () { return Promise.all([call('listPeople'), call('listBatches'), call('listQuizzes')]).then(function (r) { S.data.people = r[0].people; S.data.batches = r[1].batches; S.data.quizzes = r[2].quizzes; }); },
  talent: function () { return Promise.all([call('talentOptions'), call('listShortlists')]).then(function (r) { S.data.topts = r[0]; S.data.shortlists = r[1].shortlists; S.data.talent = S.data.talent || { picked: [], mode: 'all' }; }); },
  overview: function () { return call('superDashboard').then(function (d) { S.data.overview = d; S.orgs = d.orgs; }); },
  audit: function () { return call('auditLog').then(function (d) { S.data.audit = d.lines; }); },
  profile: function () { return S.me.role === 'super' ? Promise.resolve() : call('me').then(function (d) { S.data.profile = d.profile; S.data.request = d.request; S.data.nameHistory = d.nameHistory; }); }
};

// ---------------------------------------------------------------- render
function render() {
  var app = $('#app'), band = CONFIG.env !== 'production' ? '<div class="test-band" role="note">TEST PORTAL · sample data may be present · not for real use yet</div>' : '';
  if (!S.me) { app.innerHTML = band + viewSignIn(); return; }
  if (S.me.mustChange) { app.innerHTML = band + viewMustChange(); return; }
  var tabs = tabsFor(), body = S.loading ? '<div class="skeleton"></div><div class="skeleton" style="margin-top:16px"></div>' : (S.quiz ? viewQuiz() : (VIEWS[S.tab] || function () { return ''; })());
  app.innerHTML = band + '<header class="top"><div class="top-in"><a class="brand" href="#" data-act="home">' + emblem(30) + '<span>' + esc(CONFIG.name || 'Skill Passport') + '</span></a>' +
    '<div class="who"><b>' + esc(S.me.firstName + ' ' + (S.me.lastName || '')) + '</b>' + esc(S.me.roleName) + ' · ' + esc(S.me.orgName) + '</div>' +
    '<button class="ghost sm" data-act="signOut" type="button">Sign out</button></div>' +
    (S.quiz ? '' : '<nav class="tabs" aria-label="Sections">' + tabs.map(function (t) { return '<button type="button" data-act="tab" data-id="' + t[0] + '"' + (S.tab === t[0] ? ' aria-current="page"' : '') + '>' + esc(t[1]) + '</button>'; }).join('') + '</nav>') +
    '</header><main id="main" tabindex="-1">' + (S.me.role === 'super' && ORG_TABS.indexOf(S.tab) >= 0 && !S.quiz ? orgBar() : '') + body + '</main>';
  afterRender();
}
function afterRender() {
  $$('table').forEach(function (t) { // phone layout: each row becomes a small card, labelled from the column heading
    var heads = $$('thead th', t).map(function (th) { return th.textContent.trim(); });
    $$('tbody tr', t).forEach(function (tr) { $$('td', tr).forEach(function (td, i) { if (heads[i]) td.setAttribute('data-label', heads[i]); }); });
  });
  $$('[data-filter-list]').forEach(function (inp) { inp.oninput = function () { var q = inp.value.toLowerCase(), list = $(inp.getAttribute('data-filter-list')); $$('label', list).forEach(function (l) { l.hidden = l.textContent.toLowerCase().indexOf(q) < 0; }); }; });
  bindTips();
  var cur = $('nav.tabs [aria-current="page"]'); if (cur && cur.scrollIntoView) try { cur.scrollIntoView({ inline: 'center', block: 'nearest' }); } catch (e) { /* older browsers */ }
}
function emblem(size) { // a passport stamp with a rising path
  return '<svg class="emblem" width="' + size + '" height="' + size + '" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="17" fill="none" stroke="currentColor" stroke-width="2.5"/><circle cx="20" cy="20" r="12.5" fill="none" stroke="currentColor" stroke-width="1" stroke-dasharray="2 2.4"/><path d="M11 25l6-6 4 4 8-9" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="29" cy="14" r="2.2" fill="currentColor"/></svg>';
}
function orgBar() {
  var o = S.orgs.filter(function (x) { return x.id === S.orgId; })[0];
  return '<div class="orgbar"><span>Working in</span><b>' + esc(o ? o.name : '') + '</b><button class="sm" type="button" data-act="tab" data-id="overview">Change organization</button></div>';
}

// ---------------------------------------------------------------- sign in
var PAGES = { // three sign-in pages: learners and trainers, admins, the super admin
  user: { badge: '', tagline: 'Every training you finish is a stamp in your passport.', help: 'Forgot your password? Ask your admin or trainer to give you a new starting password.', foot: 'Your details are encrypted and visible only to your organization.' },
  admin: { badge: 'Admin sign-in', tagline: 'Manage quizzes, people, batches and talent for your organization.', help: 'Forgot your password? Ask the portal\'s super admin for a new starting password.', foot: '' },
  super: { badge: 'Super admin sign-in', tagline: 'Every organization, dashboard and backup.', help: 'Lost access? The owner of the Google account can run resetSuperAdmin in the Apps Script editor to get a new starting password.', foot: 'This page is for the portal owner only.' }
};
function pageLink(page, label) { // the live app needs a real link that leaves Google's frame; the preview switches in place
  if (CONFIG.preview) return '<a href="#" data-act="loginPage" data-id="' + page + '">' + label + '</a>';
  return '<a href="' + esc((CONFIG.url || '') + (page === 'user' ? '' : '?page=' + page)) + '" target="_top">' + label + '</a>';
}
function viewSignIn() {
  var page = PAGES[CONFIG.page] ? CONFIG.page : 'user', P = PAGES[page];
  var foot = page === 'admin' ? 'Learner or trainer? ' + pageLink('user', 'Use the main sign-in page') + '.' : page === 'user' ? P.foot + '<br>Admin? ' + pageLink('admin', 'Admin sign-in') : P.foot;
  return '<div class="cover-wrap"><div class="cover' + (page !== 'user' ? ' staff' : '') + '">' + emblem(64) +
    (P.badge ? '<p class="cover-badge">' + esc(P.badge) + '</p>' : '') +
    '<h1 style="text-align:center">' + esc(CONFIG.name || 'Skill Passport') + '</h1><p class="tagline" style="text-align:center">' + esc(P.tagline) + '</p>' +
    '<form data-form="login" novalidate><div class="field"><label for="li-id">Email or mobile number</label><input id="li-id" name="id" autocomplete="username" inputmode="email" required aria-describedby="li-hint"><div id="li-hint" class="hint">Any format works, for example 98765 43210</div></div>' +
    '<div class="field"><label for="li-pw">Password</label><input id="li-pw" name="password" type="password" autocomplete="current-password" required></div>' +
    '<label class="check"><input type="checkbox" name="remember"> Keep me signed in on this device</label>' +
    '<button class="primary" type="submit" style="width:100%;margin-top:6px">Sign in</button>' +
    '<p class="small muted" style="margin:12px 0 0">' + esc(P.help) + '</p></form>' +
    '<div class="cover-foot">' + foot + '</div></div></div>';
}
function viewMustChange() {
  return '<div class="cover-wrap"><div class="cover">' + emblem(56) + '<h1 style="text-align:center;font-size:1.7rem">Choose your own password</h1><p class="tagline" style="text-align:center">One quick step before your first training.</p>' +
    '<form data-form="changePw"><div class="field"><label for="cp-cur">Starting password</label><input id="cp-cur" name="current" type="password" autocomplete="current-password" required></div>' +
    pwFields() + '<button class="primary" type="submit" style="width:100%">Save and continue</button></form></div></div>';
}
function pwFields() {
  return '<div class="field"><label for="cp-new">New password <span class="hint">at least 10 characters. A short sentence is easy to remember.</span></label><input id="cp-new" name="next" type="password" autocomplete="new-password" minlength="10" required></div>' +
    '<div class="field"><label for="cp-again">Type it again</label><input id="cp-again" name="again" type="password" autocomplete="new-password" minlength="10" required></div>';
}

// ---------------------------------------------------------------- learner: the passport
function ring(value, size, label) {
  var r = size / 2 - 7, c = 2 * Math.PI * r, v = Math.max(0, Math.min(100, value || 0));
  return '<svg class="ring" width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size + '" role="img" aria-label="' + esc(label) + '"><circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" fill="none" stroke="var(--line)" stroke-width="9"/>' +
    '<circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" fill="none" stroke="var(--accent)" stroke-width="9" stroke-linecap="round" stroke-dasharray="' + (c * v / 100) + ' ' + c + '" transform="rotate(-90 ' + size / 2 + ' ' + size / 2 + ')"/>' +
    '<text x="50%" y="50%" text-anchor="middle" dominant-baseline="central" style="font:800 ' + Math.round(size / 4.6) + 'px var(--display);fill:var(--text)">' + Math.round(v) + '%</text></svg>';
}
function viewHome() {
  var d = S.data.home; if (!d) return '';
  var list = d.assignments, done = list.filter(function (a) { return a.status === 'completed'; }).length, open = list.filter(function (a) { return !a.done; });
  var share = list.length ? done * 100 / list.length : 0;
  var nudge = !list.length ? 'No trainings yet. Your trainer will add them here.' : !open.length ? 'Every training is finished. Well done!' :
    done ? 'You have ' + plural(done, 'stamp') + ' already. ' + plural(open.length, 'training') + ' to go.' : 'Start with the first training below. Each one takes only a few minutes.';
  var html = '<div class="head"><div class="passport-head">' + ring(share, 110, done + ' of ' + list.length + ' trainings completed') +
    '<div><p class="muted small" style="margin:0">Skill passport of</p><h1>' + esc(S.me.firstName + ' ' + (S.me.lastName || '')) + '</h1><p style="margin:0">' + esc(nudge) + '</p></div></div></div>';
  d.reminders.forEach(function (r) {
    html += '<div class="reminder" role="note"><span aria-hidden="true">⏰</span><div><b>' + esc(r.title) + '</b> · ' + esc(dueText(r.daysLeft)) + '. ' + (r.daysLeft < 0 ? 'It is not too late, you can still finish it.' : 'A few minutes now keeps you on track.') + '</div></div>';
  });
  html += '<h2>My trainings</h2>' + (list.length ? '<div class="stamps">' + list.map(stampCard).join('') + '</div>' : '<div class="card empty">Nothing assigned yet.</div>');
  if (d.history.length || d.profile.otherTrainings.length) html += '<div class="card" style="margin-top:16px"><h3>My training history</h3>' + historyTable(d.history) +
    (d.profile.otherTrainings.length ? '<p class="small" style="margin-top:10px"><b>Trainings completed elsewhere:</b> ' + d.profile.otherTrainings.map(function (t) { return '<span class="tag">' + esc(t) + '</span>'; }).join('') + '</p>' : '') +
    (d.nameHistory.length ? '<p class="small muted">Your record keeps every training under the name you had when you completed it.</p>' : '') + '</div>';
  return html;
}
var STATUS = { completed: ['var(--good)', 'Completed', '✓'], retry: ['var(--warning)', 'Try again', '↻'], not_started: ['var(--neutral)', 'Not started', '○'], overdue: ['var(--critical)', 'Overdue', '!'], not_passed: ['var(--serious)', 'Not passed', '×'] };
function pill(key) { var s = STATUS[key] || STATUS.not_started; return '<span class="pill"><i style="background:' + s[0] + '"></i><span aria-hidden="true">' + s[2] + '</span> ' + s[1] + '</span>'; }
function stampCard(a) {
  var stamp = a.status === 'completed' ? '<div class="stamp' + (S.justStamped === a.id ? ' stamp-drop' : '') + '" aria-hidden="true"><span>Passed<b>' + esc(Math.round(a.bestPct)) + '%</b></span></div>' : '<div class="stamp blank" aria-hidden="true">' + (a.attempts ? esc(Math.round(a.bestPct || 0)) + '%' : 'Stamp<br>here') + '</div>';
  var btn = '';
  if (!a.done) btn = '<button class="primary go" type="button" data-act="startQuiz" data-id="' + esc(a.id) + '">' + (a.attempts ? 'Try again' : 'Start') + ' · ' + plural(a.count, 'question') + '</button>';
  else btn = '<button class="go" type="button" data-act="review" data-id="' + esc(a.id) + '">See answers</button>';
  return '<article class="stamp-card ' + (a.status === 'completed' ? '' : 'pending') + '">' + stamp + '<h3>' + esc(a.title) + '</h3><div>' + pill(a.status) + '</div>' +
    '<div class="meta">' + (a.status === 'completed' ? 'Completed ' + esc(fdate(a.completedOn)) : esc(dueText(a.daysLeft)) + (a.dueDate ? ' · ' + esc(fdate(a.dueDate)) : '')) + '<br>' +
    (a.timeLimit ? esc(a.timeLimit) + ' min · ' : '') + 'pass mark ' + esc(a.passPct) + '% · ' + esc(a.attempts) + ' of ' + esc(a.allowed) + ' tries used</div>' + btn + '</article>';
}

// ---------------------------------------------------------------- quiz taking
function quizKey(id) { return 'sp.q.' + id; }
function startQuiz(id) {
  var saved = null; try { saved = JSON.parse(lget(quizKey(id)) || 'null'); } catch (e) { saved = null; }
  S.loading = true; render();
  call('startQuiz', { assignmentId: id }).then(function (d) {
    var q = { assignmentId: id, quiz: d.quiz, questions: d.questions, i: 0, answers: {}, startedAt: new Date().toISOString(), attemptId: randomId('t_') };
    if (saved && saved.quizId === d.quiz.id && saved.attemptsLeft === d.quiz.attemptsLeft) { q.answers = saved.answers || {}; q.i = saved.i || 0; q.startedAt = saved.startedAt; q.attemptId = saved.attemptId; }
    q.deadline = d.quiz.timeLimit ? Date.parse(q.startedAt) + d.quiz.timeLimit * 60000 : 0;
    S.quiz = q; S.loading = false; saveQuiz(); render(); tick();
    var t = $('.qtext'); if (t) t.focus();
  }).catch(function (e) { S.loading = false; render(); fail(e); });
}
function saveQuiz() { var q = S.quiz; if (!q || q.result) return; lset(quizKey(q.assignmentId), JSON.stringify({ quizId: q.quiz.id, attemptsLeft: q.quiz.attemptsLeft, answers: q.answers, i: q.i, startedAt: q.startedAt, attemptId: q.attemptId })); }
function tick() {
  clearInterval(S.timer);
  if (!S.quiz || !S.quiz.deadline || S.quiz.result) return;
  S.timer = setInterval(function () {
    var q = S.quiz; if (!q || q.result || q.sending) { clearInterval(S.timer); return; }
    var left = Math.max(0, Math.round((q.deadline - Date.now()) / 1000)), el = $('.timer');
    if (el) { el.textContent = Math.floor(left / 60) + ':' + ('0' + left % 60).slice(-2); el.className = 'timer' + (left <= 60 ? ' low' : ''); }
    if (left === 60) toast('One minute left.');
    if (left <= 0) { clearInterval(S.timer); toast('Time is up. Sending your answers now.'); submitQuiz(0); }
  }, 1000);
}
function viewQuiz() {
  var q = S.quiz;
  if (q.result) return viewResult();
  if (q.review) return viewReview();
  var item = q.questions[q.i], n = q.questions.length, answered = Object.keys(q.answers).length, mine = q.answers[item.id];
  var left = q.deadline ? Math.max(0, Math.round((q.deadline - Date.now()) / 1000)) : 0;
  return '<section class="quiz" aria-labelledby="qt"><div class="head"><div><p class="muted small" style="margin:0">' + esc(q.quiz.title) + '</p><h1 id="qt" class="sr">' + esc(q.quiz.title) + '</h1></div>' +
    '<button class="ghost sm" type="button" data-act="leaveQuiz">Save and leave</button></div>' +
    '<div class="progress" role="progressbar" aria-label="Answered" aria-valuemin="0" aria-valuemax="' + n + '" aria-valuenow="' + answered + '"><span style="width:' + (answered * 100 / n) + '%"></span></div>' +
    '<div class="qhead"><b>Question ' + (q.i + 1) + ' of ' + n + '</b>' + (q.deadline ? '<span class="timer' + (left <= 60 ? ' low' : '') + '" aria-label="Time left">' + Math.floor(left / 60) + ':' + ('0' + left % 60).slice(-2) + '</span>' : '<span class="muted small">' + answered + ' answered</span>') + '</div>' +
    '<div class="card"><p class="qtext" tabindex="-1">' + esc(item.text) + '</p><div class="opts" role="radiogroup" aria-label="Options">' +
    item.options.map(function (o, k) { var L = 'ABCD'[k]; return '<button type="button" class="opt" role="radio" aria-checked="' + (mine === L) + '" data-act="answer" data-id="' + L + '"><span class="letter">' + L + '</span><span>' + esc(o) + '</span></button>'; }).join('') +
    '</div></div><div class="qnav"><button type="button" data-act="qPrev"' + (q.i ? '' : ' disabled') + '>Back</button>' +
    (q.i < n - 1 ? '<button type="button" class="primary" data-act="qNext">Next</button>' : '<button type="button" class="primary" data-act="qFinish">Finish and submit</button>') + '</div>' +
    '<div class="dots" aria-label="Jump to a question">' + q.questions.map(function (x, k) { return '<button type="button" data-act="qJump" data-id="' + k + '" class="' + (q.answers[x.id] ? 'answered' : '') + '"' + (k === q.i ? ' aria-current="step"' : '') + ' aria-label="Question ' + (k + 1) + (q.answers[x.id] ? ', answered' : '') + '">' + (k + 1) + '</button>'; }).join('') + '</div>' +
    (q.sending ? '<p class="muted" role="status" style="margin-top:16px">' + esc(q.sending) + '</p>' : '') + '</section>';
}
function submitQuiz(tries) {
  var q = S.quiz; if (!q) return;
  q.sending = tries ? 'Busy moment. Trying again to save your answers (try ' + (tries + 1) + ')…' : 'Saving your answers…'; render();
  call('submitQuiz', { assignmentId: q.assignmentId, attemptId: q.attemptId, answers: q.answers, startedAt: q.startedAt }).then(function (r) {
    clearInterval(S.timer); lset(quizKey(q.assignmentId), null);
    q.sending = ''; q.result = r; render(); celebrate(r.passed);
  }).catch(function (e) {
    var retry = e.code === 'BUSY' || e.code === 'NETWORK' || e.code === 'SERVER' || e.code === 'SLOW_DOWN';
    if (retry && tries < 5) { setTimeout(function () { submitQuiz(tries + 1); }, Math.min(30000, 1500 * Math.pow(2, tries)) + Math.random() * 1500); return; }
    q.sending = 'Your answers are kept on this device. Press "Finish and submit" again to send them.'; render(); fail(e);
  });
}
function viewResult() {
  var r = S.quiz.result;
  var msg = r.passed ? 'Stamped! This training is now in your passport.' : r.attemptsLeft ? 'Not there yet, and that is fine. You need ' + r.passPct + '%. You have ' + plural(r.attemptsLeft, 'more try', 'more tries') + '.' : 'You have used all your tries. Your trainer will help you with the next step.';
  return '<section class="quiz result card" aria-live="polite">' + (r.passed ? '<div class="stamp stamp-drop" style="position:static;margin:0 auto;width:110px;height:110px;font-size:.9rem"><span>Passed<b>' + esc(Math.round(r.pct)) + '%</b></span></div>' : '') +
    '<h1>' + esc(r.title) + '</h1><p class="big">' + esc(r.score) + ' / ' + esc(r.total) + '</p><p>' + esc(pct(r.pct)) + ' · pass mark ' + esc(r.passPct) + '%</p><p>' + esc(msg) + '</p>' +
    '<div class="row-btns" style="justify-content:center">' + (r.passed || !r.attemptsLeft ? '<button type="button" data-act="review" data-id="' + esc(S.quiz.assignmentId) + '">See answers</button>' : '') +
    '<button type="button" class="primary" data-act="backHome">Back to my passport</button></div></section>';
}
function viewReview() {
  var r = S.quiz.review;
  return '<section class="quiz card"><div class="head"><h1>' + esc(r.title) + '</h1><button type="button" data-act="backHome">Back</button></div>' + r.items.map(function (x, n) {
    var right = x.mine === x.correct;
    return '<div class="review-item"><p><b>' + (n + 1) + '. ' + esc(x.text) + '</b></p><p>' + (x.mine ? 'Your answer: ' + esc(x.mine) + ') ' + esc(x.options['ABCD'.indexOf(x.mine)]) + ' ' : 'Not answered. ') +
      '<span class="' + (right ? 'ok' : 'no') + '">' + (right ? '✓ Right' : '✗') + '</span></p>' + (right ? '' : '<p>Right answer: ' + esc(x.correct) + ') ' + esc(x.options['ABCD'.indexOf(x.correct)]) + '</p>') + '</div>';
  }).join('') + '</section>';
}
var CELEBRATIONS = ['confetti', 'stamp', 'sweep'];
function celebrate(passed) {
  if (!passed || document.documentElement.getAttribute('data-calm') === '1') return;
  var last = lget('sp.lastCeleb'), pool = CELEBRATIONS.filter(function (c) { return c !== last; }), pick = pool[Math.floor(Math.random() * pool.length)];
  lset('sp.lastCeleb', pick);
  if (pick === 'confetti') {
    var box = document.createElement('div'), colors = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#6a4ce2'];
    box.className = 'celebrate'; box.setAttribute('aria-hidden', 'true');
    for (var i = 0; i < 60; i++) { var p = document.createElement('i'); p.style.left = Math.random() * 100 + 'vw'; p.style.background = colors[i % colors.length]; p.style.animationDelay = Math.random() * .6 + 's'; box.appendChild(p); }
    document.body.appendChild(box); setTimeout(function () { box.remove(); }, 2600);
  } else if (pick === 'sweep') { var h = $('.result h1'); if (h) h.classList.add('sweep'); var b = $('.result .big'); if (b) b.classList.add('pop'); }
  else { var s = $('.result .stamp'); if (s) { s.classList.remove('stamp-drop'); void s.offsetWidth; s.classList.add('stamp-drop'); } }
}

// ---------------------------------------------------------------- charts (thin marks, labels, hover, table view)
function kpis(list) { return '<div class="kpis">' + list.map(function (k) { return '<div class="kpi"><div class="v">' + esc(k[1]) + '</div><div class="l">' + esc(k[0]) + '</div></div>'; }).join('') + '</div>'; }
function segBar(split, id) {
  var keys = ['completed', 'retry', 'not_started', 'overdue', 'not_passed'], total = keys.reduce(function (n, k) { return n + (split[k] || 0); }, 0);
  if (!total) return '<p class="muted">Nothing assigned yet.</p>';
  var table = S['tbl' + id];
  return '<div class="chart"><div class="chart-actions no-print"><button type="button" class="ghost sm" data-act="toggleTable" data-id="' + id + '">' + (table ? 'Show chart' : 'Show table') + '</button></div>' +
    (table ? '<div class="table-wrap"><table><thead><tr><th>Status</th><th class="num">Trainings</th><th class="num">Share</th></tr></thead><tbody>' + keys.map(function (k) { return '<tr><td>' + pill(k) + '</td><td class="num">' + (split[k] || 0) + '</td><td class="num">' + pct(percent(split[k] || 0, total)) + '</td></tr>'; }).join('') + '</tbody></table></div>' :
      '<div class="segbar" role="img" aria-label="' + esc(keys.map(function (k) { return STATUS[k][1] + ' ' + (split[k] || 0); }).join(', ')) + '">' + keys.filter(function (k) { return split[k]; }).map(function (k) {
        var w = split[k] * 100 / total;
        return '<div data-tip="' + esc(STATUS[k][1] + ': ' + split[k] + ' (' + pct(percent(split[k], total)) + ')') + '" class="' + (k === 'retry' ? 'dark-ink' : '') + '" style="flex:' + split[k] + ' 1 0;background:' + STATUS[k][0] + '">' + (w >= 9 ? esc(split[k]) : '') + '</div>';
      }).join('') + '</div><div class="legend">' + keys.map(function (k) { return '<span><i style="background:' + STATUS[k][0] + '"></i>' + esc(STATUS[k][1]) + ' ' + (split[k] || 0) + '</span>'; }).join('') + '</div>') + '</div>';
}
function columns(trend, id) {
  var max = Math.max.apply(null, trend.map(function (t) { return t.completed; }).concat([1])), W = window.innerWidth < 640 ? 340 : 560, H = window.innerWidth < 640 ? 150 : 170, pad = 24, bw = (W - pad) / trend.length;
  var table = S['tbl' + id], total = trend.reduce(function (n, t) { return n + t.completed; }, 0);
  if (table) return '<div class="chart"><div class="chart-actions no-print"><button type="button" class="ghost sm" data-act="toggleTable" data-id="' + id + '">Show chart</button></div><div class="table-wrap"><table><thead><tr><th>Day</th><th class="num">Completed</th></tr></thead><tbody>' + trend.map(function (t) { return '<tr><td>' + esc(fdate(t.date)) + '</td><td class="num">' + t.completed + '</td></tr>'; }).join('') + '</tbody></table></div></div>';
  var bars = trend.map(function (t, k) {
    var h = t.completed ? Math.max(4, (H - 40) * t.completed / max) : 0, x = pad + k * bw + bw * .18, y = H - 22 - h;
    return '<g><rect x="' + (pad + k * bw) + '" y="0" width="' + bw + '" height="' + (H - 22) + '" fill="transparent" tabindex="0" data-tip="' + esc(fdate(t.date) + ': ' + plural(t.completed, 'completion')) + '" aria-label="' + esc(fdate(t.date) + ': ' + plural(t.completed, 'completion')) + '"/>' +
      (h ? '<path d="M' + x + ',' + (H - 22) + 'V' + (y + 4) + 'q0,-4 4,-4h' + (bw * .64 - 8) + 'q4,0 4,4V' + (H - 22) + 'Z" fill="var(--series)" pointer-events="none"/>' : '') +
      ((W < 400 ? k % 3 === 1 : k % 2 === 1) || k === trend.length - 1 ? '<text x="' + (pad + k * bw + bw / 2) + '" y="' + (H - 6) + '" text-anchor="middle">' + esc(fshort(t.date)) + '</text>' : '') + '</g>';
  }).join('');
  var grid = [0, .5, 1].map(function (f) { var v = Math.round(max * f), y = H - 22 - (H - 40) * f; return '<line x1="' + pad + '" x2="' + W + '" y1="' + y + '" y2="' + y + '" stroke="var(--grid)" stroke-width="1"/><text x="' + (pad - 6) + '" y="' + (y + 4) + '" text-anchor="end">' + v + '</text>'; }).join('');
  return '<div class="chart"><div class="chart-actions no-print"><button type="button" class="ghost sm" data-act="toggleTable" data-id="' + id + '">Show table</button></div><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(total + ' trainings completed in the last 14 days') + '">' + grid + bars + '</svg></div>';
}
function hbars(items, id) {
  if (!items.length) return '<p class="muted">No quizzes assigned yet.</p>';
  var table = S['tbl' + id];
  if (table) return '<div class="chart"><div class="chart-actions no-print"><button type="button" class="ghost sm" data-act="toggleTable" data-id="' + id + '">Show chart</button></div><div class="table-wrap"><table><thead><tr><th>Quiz</th><th class="num">Assigned</th><th class="num">Completed</th><th class="num">Average best score</th></tr></thead><tbody>' + items.map(function (b) { return '<tr><td>' + esc(b.title) + '</td><td class="num">' + b.assigned + '</td><td class="num">' + b.completed + ' (' + pct(b.completionPct) + ')</td><td class="num">' + pct(b.avgPct) + '</td></tr>'; }).join('') + '</tbody></table></div></div>';
  return '<div class="chart"><div class="chart-actions no-print"><button type="button" class="ghost sm" data-act="toggleTable" data-id="' + id + '">Show table</button></div>' + items.map(function (b) {
    return '<div style="margin:10px 0" data-tip="' + esc(b.title + ': ' + b.completed + ' of ' + b.assigned + ' completed, average best score ' + pct(b.avgPct)) + '"><div style="display:flex;justify-content:space-between;gap:8px;font-size:.92rem"><span>' + esc(b.title) + '</span><b>' + pct(b.completionPct) + '</b></div>' +
      '<div style="height:12px;background:var(--grid);border-radius:4px;overflow:hidden" role="img" aria-label="' + esc(b.title + ' ' + pct(b.completionPct) + ' completed') + '"><div style="height:100%;width:' + b.completionPct + '%;background:var(--series);border-radius:0 4px 4px 0"></div></div>' +
      '<div class="small muted">' + b.completed + ' of ' + b.assigned + ' completed · average best score ' + pct(b.avgPct) + '</div></div>';
  }).join('') + '</div>';
}
function bindTips() {
  $$('.chart').forEach(function (ch) {
    var tip = null;
    var show = function (el) { if (!tip) { tip = document.createElement('div'); tip.className = 'tip'; ch.appendChild(tip); } var r = el.getBoundingClientRect(), c = ch.getBoundingClientRect(); tip.textContent = el.getAttribute('data-tip'); tip.style.left = (r.left - c.left + r.width / 2) + 'px'; tip.style.top = (r.top - c.top) + 'px'; };
    var hide = function () { if (tip) { tip.remove(); tip = null; } };
    $$('[data-tip]', ch).forEach(function (el) { el.onmouseenter = function () { show(el); }; el.onfocus = function () { show(el); }; el.onmouseleave = hide; el.onblur = hide; });
  });
}

// ---------------------------------------------------------------- trainer
function viewTrainer() {
  var d = S.data.tdash; if (!d) return '';
  var k = d.kpis, f = S.filter;
  var rows = d.rows.filter(function (r) { return f === 'all' || (f === 'followups' ? r.followUp && r.followUp <= d.today && !r.done : f === 'soon' ? !r.done && r.daysLeft !== null && r.daysLeft >= 0 && r.daysLeft <= 3 : r.status === f); });
  rows.sort(function (a, b) { return (a.done - b.done) || String(a.dueDate).localeCompare(String(b.dueDate)); });
  var chip = function (id, label) { return '<button type="button" class="chip" data-act="filter" data-id="' + id + '" aria-pressed="' + (f === id) + '">' + esc(label) + '</button>'; };
  return '<div class="head"><div><h1>My learners</h1><p class="muted" style="margin:0">Who needs a nudge today, and who has finished.</p></div></div>' +
    kpis([['Completion', pct(k.completionPct)], ['Follow-ups due today', k.followUpsDue], ['Due in 3 days', k.dueSoon], ['Overdue', k.overdue], ['Average best score', pct(k.avgPct)]]) +
    '<div class="cols"><div class="card"><h3>Where everyone is</h3>' + segBar(d.split, 'tsplit') + '</div><div class="card"><h3>Completions, last 14 days</h3>' + columns(d.trend, 'ttrend') + '</div></div>' +
    '<div class="card"><div class="head"><h2>Learners and trainings</h2><div class="chips" role="group" aria-label="Filter">' + chip('all', 'All') + chip('followups', 'Follow-ups due') + chip('soon', 'Due soon') + chip('overdue', 'Overdue') + chip('completed', 'Completed') + '</div></div>' +
    (rows.length ? '<div class="table-wrap"><table><thead><tr><th>Learner</th><th>Training</th><th>Status</th><th>Target date</th><th class="num">Best score</th><th>Follow-up</th><th></th></tr></thead><tbody>' + rows.map(function (r) {
      return '<tr><td><b>' + esc(r.name) + '</b><div class="small">' + (r.phone ? '<a href="tel:' + esc(r.phone.replace(/[^\d+]/g, '')) + '">' + esc(r.phone) + '</a>' : '') + (r.email ? ' · <a href="mailto:' + esc(r.email) + '">email</a>' : '') + '</div></td>' +
        '<td>' + esc(r.title) + '</td><td>' + pill(r.status) + '</td><td class="nowrap">' + esc(fdate(r.dueDate)) + '</td><td class="num">' + pct(r.bestPct) + '</td>' +
        '<td>' + (r.followUp ? '<b class="nowrap">' + esc(fdate(r.followUp)) + '</b>' : '<span class="muted">–</span>') + (r.note ? '<div class="small muted">' + esc(r.note) + '</div>' : '') + '</td>' +
        '<td><button type="button" class="sm" data-act="followUp" data-id="' + esc(r.id) + '">Set follow-up</button></td></tr>';
    }).join('') + '</tbody></table></div>' : '<div class="empty">No trainings match this filter.</div>') + '</div>';
}
function followUpDialog(id) {
  var r = (S.data.tdash ? S.data.tdash.rows : []).filter(function (x) { return x.id === id; })[0]; if (!r) return;
  openDialog('Follow-up with ' + r.name, '<p class="muted">' + esc(r.title) + ' · ' + esc(dueText(r.daysLeft)) + '</p><form data-form="followUp"><input type="hidden" name="assignmentId" value="' + esc(id) + '">' +
    '<div class="field"><label for="fu-d">Follow-up date</label><input id="fu-d" type="date" name="date" value="' + esc(r.followUp || addDays(today(), 2)) + '"></div>' +
    '<div class="field"><label for="fu-n">Note <span class="hint">only trainers and admins see this</span></label><textarea id="fu-n" name="note" maxlength="500">' + esc(r.note) + '</textarea></div>' +
    '<div class="dlg-foot"><button type="button" data-act="closeDlg">Cancel</button><button class="primary" type="submit">Save</button></div></form>');
}

// ---------------------------------------------------------------- day report (trainer and admin)
function viewReport() {
  var r = S.data.report; if (!r) return '';
  var sec = function (title, list, empty) {
    return '<div class="card"><h3>' + esc(title) + ' (' + list.length + ')</h3>' + (list.length ? '<div class="table-wrap"><table><thead><tr><th>Name</th><th>Training</th><th>Target date</th><th class="num">Best score</th></tr></thead><tbody>' + list.map(function (x) { return '<tr><td>' + esc(x.name) + '</td><td>' + esc(x.title) + '</td><td class="nowrap">' + esc(fdate(x.dueDate)) + '</td><td class="num">' + pct(x.pct) + '</td></tr>'; }).join('') + '</tbody></table></div>' : '<p class="muted">' + esc(empty) + '</p>') + '</div>';
  };
  var t = r.totals;
  return '<div class="head"><div><h1>End-of-day report</h1><p class="muted" style="margin:0">' + esc(r.orgName) + ' · ' + esc(fdate(r.date)) + '. The same report is emailed every evening.</p></div><button type="button" class="no-print" data-act="print">Print or save as PDF</button></div>' +
    kpis([['Completion', pct(t.completionPct)], ['Quiz attempts today', r.attemptsToday], ['Completed today', r.completedToday.length], ['Overdue', t.overdue], ['Follow-ups due', r.followUps.length]]) +
    sec('Completed today', r.completedToday, 'No completions yet today.') + sec('Follow-ups due', r.followUps, 'No follow-ups due.') + sec('Due in the next 3 days', r.dueSoon, 'Nothing due soon.') + sec('Overdue', r.overdue, 'Nobody is overdue. Great work.');
}

// ---------------------------------------------------------------- admin dashboard
function viewDash() {
  var d = S.data.dash; if (!d) return '';
  var k = d.kpis;
  return '<div class="head"><div><h1>' + esc(d.orgName) + '</h1><p class="muted" style="margin:0">Training progress on ' + esc(fdate(d.today)) + '</p></div><div class="row-btns no-print"><button type="button" data-act="tab" data-id="assign" class="primary">Assign a quiz</button><button type="button" data-act="exportDash">Download as CSV</button></div></div>' +
    kpis([['Active learners', k.learners], ['Trainers', k.trainers], ['Published quizzes', k.quizzes], ['Completion', pct(k.completionPct)], ['Overdue', k.overdue], ['Average best score', pct(k.avgPct)], ['Signed in today', k.activeToday]]) +
    (k.pendingProfiles ? '<div class="reminder" role="note"><span aria-hidden="true">⏳</span><div><b>' + plural(k.pendingProfiles, 'profile change') + ' waiting for your approval.</b> <a href="#" data-act="tab" data-id="people">Review them in People</a></div></div>' : '') +
    '<div class="cols"><div class="card"><h3>Where every training stands</h3>' + segBar(d.split, 'split') + '</div><div class="card"><h3>Completions, last 14 days</h3>' + columns(d.trend, 'trend') + '</div></div>' +
    '<div class="cols"><div class="card"><h3>Completion by quiz</h3>' + hbars(d.byQuiz, 'quiz') + '</div>' +
    '<div class="card"><h3>Trainers</h3>' + (d.trainers.length ? '<div class="table-wrap"><table><thead><tr><th>Trainer</th><th class="num">Trainings</th><th class="num">Completion</th><th class="num">Overdue</th></tr></thead><tbody>' + d.trainers.map(function (t) { return '<tr><td>' + esc(t.name) + '</td><td class="num">' + t.assigned + '</td><td class="num">' + pct(t.completionPct) + '</td><td class="num">' + t.overdue + '</td></tr>'; }).join('') + '</tbody></table></div>' : '<p class="muted">No trainers yet.</p>') + '</div></div>' +
    '<div class="card"><h3>Overdue (' + d.overdueList.length + ')</h3>' + (d.overdueList.length ? '<div class="table-wrap"><table><thead><tr><th>Learner</th><th>Training</th><th>Target date</th><th>Trainer</th></tr></thead><tbody>' + d.overdueList.map(function (o) { return '<tr><td>' + esc(o.name) + '</td><td>' + esc(o.title) + '</td><td>' + esc(fdate(o.dueDate)) + '</td><td>' + esc(o.trainer) + '</td></tr>'; }).join('') + '</tbody></table></div>' : '<p class="muted">Nobody is overdue.</p>') + '</div>';
}

// ---------------------------------------------------------------- people
function approvals() {
  var r = S.data.requests || []; if (!r.length) return '';
  return '<div class="card" id="approvals"><h2>Profile changes to approve (' + r.length + ')</h2>' + r.map(function (x) {
    return '<div class="review-item"><div class="head" style="margin-bottom:8px"><div><b>' + esc(x.name) + '</b> <span class="muted small">' + esc(x.roleName) + ' · asked ' + esc(fdate(x.createdOn)) + '</span>' + (x.note ? '<div class="small">Note: ' + esc(x.note) + '</div>' : '') + '</div>' +
      '<div class="row-btns"><button type="button" class="sm primary" data-act="approveRequest" data-id="' + esc(x.id) + '">Approve</button><button type="button" class="sm" data-act="rejectRequest" data-id="' + esc(x.id) + '">Turn down</button></div></div>' + changeTable(x) + '</div>';
  }).join('') + '</div>';
}
function viewPeople() {
  var list = S.data.people || [], q = (S.pq || '').toLowerCase(), role = S.prole || '';
  var shown = list.filter(function (p) { return (!role || p.role === role) && (!q || (p.name + ' ' + p.email + ' ' + p.phone + ' ' + p.district + ' ' + p.jobRole).toLowerCase().indexOf(q) >= 0); });
  return '<div class="head"><div><h1>People</h1><p class="muted" style="margin:0">' + plural(list.filter(function (p) { return p.role === 'user'; }).length, 'learner') + ' and ' + plural(list.filter(function (p) { return p.role === 'trainer'; }).length, 'trainer') + '</p></div>' +
    '<div class="row-btns"><button type="button" class="primary" data-act="uploadPeople">Upload a list</button><button type="button" data-act="addPerson">Add one person</button><button type="button" data-act="peopleTemplate">Download Excel template</button></div></div>' +
    approvals() + '<div class="toolbar"><div class="field"><label for="pq">Search</label><input id="pq" type="search" value="' + esc(S.pq || '') + '" data-input="pq" placeholder="Name, email, phone, district or role"></div>' +
    '<div class="field" style="flex:0 1 200px"><label for="prole">Access</label><select id="prole" data-input="prole"><option value="">Everyone</option><option value="user"' + (role === 'user' ? ' selected' : '') + '>Learners</option><option value="trainer"' + (role === 'trainer' ? ' selected' : '') + '>Trainers</option></select></div></div>' +
    (shown.length ? '<div class="table-wrap"><table><thead><tr><th>Name</th><th>Access</th><th>Contact</th><th>Education</th><th>State / District</th><th>Role</th><th>Trainings</th><th></th></tr></thead><tbody>' + shown.map(function (p) {
      return '<tr><td><b>' + esc(p.name) + '</b>' + (p.status !== 'active' ? ' <span class="pill"><i style="background:var(--neutral)"></i>Paused</span>' : '') + (p.mustChange ? '<div class="small muted">Has not signed in yet</div>' : '') + (p.test ? '<div class="small muted">Sample account</div>' : '') + '</td>' +
        '<td>' + esc(ROLE_NAMES[p.role]) + '</td><td class="small">' + esc(p.email) + '<br>' + esc(p.phone) + '</td><td>' + esc(p.education) + '</td><td>' + esc(p.state) + (p.district ? ' / ' + esc(p.district) : '') + '</td><td>' + esc(p.jobRole) + '</td>' +
        '<td class="small">' + esc(p.completion) + '</td><td><button type="button" class="sm" data-act="personMenu" data-id="' + esc(p.id) + '">Open</button></td></tr>';
    }).join('') + '</tbody></table></div>' : '<div class="card empty">' + (list.length ? 'Nobody matches that search.' : 'No people yet. Upload your list from Excel to get started.') + '</div>');
}
function personForm(p, isNew) {
  p = p || {};
  var f = function (name, label, val, type, extra) { return '<div class="field"><label for="pf-' + name + '">' + label + '</label><input id="pf-' + name + '" name="' + name + '" type="' + (type || 'text') + '" value="' + esc(val || '') + '"' + (extra || '') + '></div>'; };
  return '<form data-form="person"><input type="hidden" name="id" value="' + esc(p.id || '') + '"><div class="grid2">' +
    f('firstName', 'First name', p.firstName, 'text', ' required maxlength="60"') + f('lastName', 'Last name', p.lastName, 'text', ' maxlength="60"') +
    f('phone', 'Phone number', p.phone, 'tel', ' inputmode="tel" autocomplete="off"') + f('email', 'Email', p.email, 'email', ' autocomplete="off"') +
    '<div class="field"><label for="pf-role">Access</label><select id="pf-role" name="role"><option value="user">Learner</option><option value="trainer"' + (p.role === 'trainer' ? ' selected' : '') + '>Trainer</option></select></div>' +
    '<div class="field"><label for="pf-ed">Education</label><select id="pf-ed" name="education"><option value="">Not given</option>' + EDUCATION.map(function (e) { return '<option' + (p.education === e ? ' selected' : '') + '>' + e + '</option>'; }).join('') + '</select></div>' +
    f('state', 'State', p.state) + f('district', 'District', p.district) + f('board', 'Board', p.board) + f('jobRole', 'Role (job)', p.jobRole) + '</div>' +
    f('skills', 'Work skills <span class="hint">separate with commas</span>', (p.skills || []).join(', ')) +
    f('otherTrainings', 'Trainings completed elsewhere <span class="hint">separate with commas</span>', (p.otherTrainings || []).join(', ')) +
    (isNew ? '<div class="field"><label for="pf-pw">Starting password <span class="hint">share it with the person; they choose their own at first sign-in</span></label><input id="pf-pw" name="password" value="' + esc(genPassword()) + '" autocomplete="off"></div>' : '') +
    '<div class="dlg-foot"><button type="button" data-act="closeDlg">Cancel</button><button class="primary" type="submit">' + (isNew ? 'Add person' : 'Save changes') + '</button></div></form>';
}
function personMenu(id) {
  var p = (S.data.people || []).filter(function (x) { return x.id === id; })[0]; if (!p) return;
  openDialog(p.name, '<div class="grid2 small"><div><b>Access</b><br>' + esc(ROLE_NAMES[p.role]) + '</div><div><b>Status</b><br>' + esc(p.status) + '</div><div><b>Phone</b><br>' + esc(p.phone || '–') + '</div><div><b>Email</b><br>' + esc(p.email || '–') + '</div>' +
    '<div><b>Education</b><br>' + esc(p.education || '–') + '</div><div><b>State / District</b><br>' + esc([p.state, p.district].filter(Boolean).join(' / ') || '–') + '</div><div><b>Board</b><br>' + esc(p.board || '–') + '</div><div><b>Role</b><br>' + esc(p.jobRole || '–') + '</div>' +
    '<div><b>Batches</b><br>' + esc(p.batches.join(', ') || '–') + '</div><div><b>Completion status</b><br>' + esc(p.completion) + '</div><div><b>Last signed in</b><br>' + esc(fdate(p.lastActive) || 'Never') + '</div></div>' +
    '<p class="small" style="margin-top:12px"><b>Work skills:</b> ' + (p.skills.map(function (s) { return '<span class="tag">' + esc(s) + '</span>'; }).join('') || '–') + '</p>' +
    '<p class="small"><b>Trainings assigned:</b> ' + (p.trainingsAssigned.map(function (s) { return '<span class="tag">' + esc(s) + '</span>'; }).join('') || '–') + '</p>' +
    '<p class="small"><b>Trainings completed:</b> ' + (p.trainingsCompleted.map(function (s) { return '<span class="tag">' + esc(s) + '</span>'; }).join('') || '–') + '</p>' +
    (p.previousNames.length ? '<p class="small"><b>Earlier names:</b> ' + p.previousNames.map(function (n) { return esc(n.name) + ' (until ' + esc(fdate(n.until)) + ')'; }).join(', ') + '</p>' : '') +
    (p.history.length ? '<h3 style="margin-top:12px">Training history</h3>' + historyTable(p.history) : '') +
    '<div class="dlg-foot" style="justify-content:flex-start"><button type="button" data-act="editPerson" data-id="' + esc(id) + '">Edit details</button><button type="button" data-act="resetPw" data-id="' + esc(id) + '">New starting password</button>' +
    '<button type="button" data-act="togglePerson" data-id="' + esc(id) + '">' + (p.status === 'active' ? 'Pause account' : 'Turn account back on') + '</button><button type="button" data-act="exportPerson" data-id="' + esc(id) + '">Download their data</button><button type="button" class="danger" data-act="deletePerson" data-id="' + esc(id) + '">Delete…</button></div>');
}
function showSecret(title, text, pw) {
  openDialog(title, '<p>' + esc(text) + '</p><p class="secret">' + esc(pw) + '</p><p class="small muted">Copy it now. Nobody, including you, can see it again. The person must choose their own password when they first sign in. A starting password stops working after 7 days.</p><div class="dlg-foot"><button type="button" class="primary" data-act="closeDlg">Done</button></div>');
}

// ---- Excel files (read and write .xlsx in the browser; nothing leaves the device until you press Upload)
function readTable(file) {
  return new Promise(function (ok, bad) {
    if (!file) return bad(new Error('Choose a file first.'));
    if (file.size > 5e6) return bad(new Error('That file is larger than 5 MB.'));
    var rd = new FileReader();
    rd.onerror = function () { bad(new Error('The file could not be read.')); };
    rd.onload = function () {
      try {
        var bytes = new Uint8Array(rd.result);
        if (/\.csv$/i.test(file.name) || /\.txt$/i.test(file.name)) return ok(parseCsv(ClientLib.strFromU8(bytes)));
        ok(parseXlsx(bytes));
      } catch (e) { bad(new Error('That does not look like an Excel (.xlsx) or CSV file. In Excel use File > Save As > Excel Workbook.')); }
    };
    rd.readAsArrayBuffer(file);
  });
}
function parseCsv(text) {
  var rows = [], row = [], cell = '', q = false;
  text = text.replace(/^\ufeff/, '');
  for (var i = 0; i < text.length; i++) {
    var c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(function (r) { return r.some(function (x) { return String(x).trim(); }); });
}
function parseXlsx(bytes) {
  var files = ClientLib.unzipSync(bytes), txt = function (p) { return files[p] ? ClientLib.strFromU8(files[p]) : ''; }, xml = function (s) { return new DOMParser().parseFromString(s, 'application/xml'); };
  var tags = function (doc, name) { return Array.prototype.slice.call(doc.getElementsByTagNameNS('*', name)); };
  var wb = xml(txt('xl/workbook.xml')), first = tags(wb, 'sheet')[0], path = 'xl/worksheets/sheet1.xml';
  if (first) {
    var rid = first.getAttribute('r:id') || first.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    tags(xml(txt('xl/_rels/workbook.xml.rels')), 'Relationship').forEach(function (r) { if (r.getAttribute('Id') === rid) { var t = r.getAttribute('Target'); path = t.charAt(0) === '/' ? t.slice(1) : 'xl/' + t.replace(/^\.\//, ''); } });
  }
  var shared = txt('xl/sharedStrings.xml') ? tags(xml(txt('xl/sharedStrings.xml')), 'si').map(function (si) { return tags(si, 't').map(function (t) { return t.textContent; }).join(''); }) : [];
  var sheet = xml(txt(path)), rows = [];
  if (!txt(path)) throw new Error('no sheet');
  tags(sheet, 'row').forEach(function (r) {
    var out = [], n = Number(r.getAttribute('r')) - 1;
    tags(r, 'c').forEach(function (c) {
      var ref = c.getAttribute('r') || '', col = 0, m = ref.match(/^[A-Z]+/); if (m) for (var k = 0; k < m[0].length; k++) col = col * 26 + m[0].charCodeAt(k) - 64; col = m ? col - 1 : out.length;
      var t = c.getAttribute('t'), v = tags(c, 'v')[0], val = '';
      if (t === 's') val = shared[Number(v && v.textContent)] || ''; else if (t === 'inlineStr') val = tags(c, 't').map(function (x) { return x.textContent; }).join(''); else val = v ? v.textContent : '';
      out[col] = val;
    });
    for (var i = 0; i < out.length; i++) if (out[i] === undefined) out[i] = '';
    rows[n >= 0 ? n : rows.length] = out;
  });
  return rows.filter(function (r) { return r && r.some(function (x) { return String(x).trim(); }); });
}
function xmlEsc(s) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ''); }
function colName(n) { var s = ''; n++; while (n) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
var XMLDECL = '<' + '?xml version="1.0" encoding="UTF-8" standalone="yes"?' + '>';
function writeXlsx(rows, sheetName) {
  var u = ClientLib.strToU8, data = rows.map(function (r, i) { return '<row r="' + (i + 1) + '">' + r.map(function (v, j) { return '<c r="' + colName(j) + (i + 1) + '" t="inlineStr"' + (i === 0 ? ' s="1"' : '') + '><is><t xml:space="preserve">' + xmlEsc(v) + '</t></is></c>'; }).join('') + '</row>'; }).join('');
  var widths = rows[0].map(function (h, j) { var w = Math.min(60, Math.max(12, String(h).length + 2)); return '<col min="' + (j + 1) + '" max="' + (j + 1) + '" width="' + w + '" customWidth="1"/>'; }).join('');
  return ClientLib.zipSync({
    '[Content_Types].xml': u(XMLDECL + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'),
    '_rels/.rels': u(XMLDECL + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': u(XMLDECL + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="' + xmlEsc(sheetName).slice(0, 31) + '" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': u(XMLDECL + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'),
    'xl/styles.xml': u(XMLDECL + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf xfId="0"/><xf fontId="1" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'),
    'xl/worksheets/sheet1.xml': u(XMLDECL + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>' + widths + '</cols><sheetData>' + data + '</sheetData></worksheet>')
  });
}
function download(name, bytes, type) {
  var blob = new Blob([bytes], { type: type }), a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
function csvCell(v) { v = String(v === null || v === undefined ? '' : v); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; } // stops spreadsheet formulas
function downloadCsv(name, rows) { download(name, '\ufeff' + rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n'), 'text/csv;charset=utf-8'); }
var QUIZ_HEAD = ['Question', 'Option A', 'Option B', 'Option C', 'Option D', 'Correct Option'];
var PEOPLE_HEAD = ['First Name', 'Last Name', 'Phone', 'Email', 'Access (User or Trainer)', 'Education (School, Graduate or Post Graduate)', 'Work Skills', 'Trainings Completed', 'State', 'District', 'Board', 'Role', 'Batch'];
function norm(h) { return String(h || '').toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]/g, ''); }
function mapRows(rows, fields) { // header names are matched loosely, so "First name", "FIRST NAME" and "first_name" all work
  if (!rows.length) throw new Error('The file is empty.');
  var head = rows[0].map(norm), idx = {};
  Object.keys(fields).forEach(function (k) { idx[k] = -1; fields[k].forEach(function (alias) { if (idx[k] < 0) idx[k] = head.indexOf(alias); }); });
  return { idx: idx, rows: rows.slice(1).map(function (r) { var o = {}; Object.keys(idx).forEach(function (k) { o[k] = idx[k] >= 0 ? String(r[idx[k]] === undefined ? '' : r[idx[k]]).trim() : ''; }); return o; }) };
}
var QUIZ_FIELDS = { text: ['question', 'questions', 'questiontext'], a: ['optiona', 'a', 'option1'], b: ['optionb', 'b', 'option2'], c: ['optionc', 'c', 'option3'], d: ['optiond', 'd', 'option4'], correct: ['correctoption', 'correct', 'answer', 'correctanswer'] };
var PEOPLE_FIELDS = { firstName: ['firstname', 'first', 'name'], lastName: ['lastname', 'last', 'surname'], phone: ['phone', 'phonenumber', 'mobile', 'mobilenumber'], email: ['email', 'emailid', 'emailaddress'], access: ['access', 'accesslevel', 'type'],
  education: ['education'], skills: ['workskills', 'skills'], otherTrainings: ['trainingscompleted', 'trainings'], state: ['state'], district: ['district'], board: ['board'], jobRole: ['role', 'jobrole', 'designation'], batch: ['batch', 'group'] };

// ---- quizzes
function viewQuizzes() {
  var list = S.data.quizzes || [];
  return '<div class="head"><div><h1>Quizzes</h1><p class="muted" style="margin:0">Each quiz is one training. Upload it from Excel: question, four options and the correct option.</p></div>' +
    '<div class="row-btns"><button type="button" class="primary" data-act="uploadQuiz">Upload a quiz</button><button type="button" data-act="quizTemplate">Download Excel template</button></div></div>' +
    (list.length ? '<div class="table-wrap"><table><thead><tr><th>Title</th><th>Status</th><th class="num">Questions</th><th class="num">Pass mark</th><th class="num">Time</th><th class="num">Tries</th><th class="num">Completed</th><th></th></tr></thead><tbody>' + list.map(function (q) {
      var st = { draft: 'Draft (hidden)', published: 'Published', archived: 'Archived' }[q.status];
      return '<tr><td><b>' + esc(q.title) + '</b>' + (q.test ? '<div class="small muted">Sample quiz</div>' : '') + '<div class="small muted">' + esc(q.description) + '</div></td><td>' + esc(st) + '</td><td class="num">' + q.count + '</td><td class="num">' + q.passPct + '%</td><td class="num">' + (q.timeLimit ? q.timeLimit + ' min' : 'None') + '</td><td class="num">' + q.attempts + '</td><td class="num">' + q.completed + ' / ' + q.assigned + '</td>' +
        '<td><div class="row-btns"><button type="button" class="sm" data-act="viewQuiz" data-id="' + esc(q.id) + '">Questions</button>' +
        (q.status !== 'published' ? '<button type="button" class="sm primary" data-act="quizStatus" data-id="' + esc(q.id) + '" data-to="published">Publish</button>' : '<button type="button" class="sm" data-act="quizStatus" data-id="' + esc(q.id) + '" data-to="draft">Unpublish</button>') +
        (q.status !== 'archived' ? '<button type="button" class="sm ghost" data-act="quizStatus" data-id="' + esc(q.id) + '" data-to="archived">Archive</button>' : '') + '</div></td></tr>';
    }).join('') + '</tbody></table></div>' : '<div class="card empty">No quizzes yet. Download the template, fill it in Excel, then upload it.</div>');
}
function uploadQuizDialog() {
  openDialog('Upload a quiz', '<form data-form="quizUpload"><div class="field"><label for="qf-file">Excel file <span class="hint">.xlsx or .csv with columns: ' + QUIZ_HEAD.join(', ') + '</span></label><input id="qf-file" type="file" name="file" accept=".xlsx,.csv" data-change="quizFile" required></div>' +
    '<div id="qf-preview"></div><div class="grid2"><div class="field"><label for="qf-title">Quiz title</label><input id="qf-title" name="title" required maxlength="120"></div><div class="field"><label for="qf-pass">Pass mark (%)</label><input id="qf-pass" name="passPct" type="number" min="1" max="100" value="60"></div>' +
    '<div class="field"><label for="qf-time">Time limit (minutes, 0 = none)</label><input id="qf-time" name="timeLimit" type="number" min="0" max="240" value="0"></div><div class="field"><label for="qf-tries">Tries allowed</label><input id="qf-tries" name="attempts" type="number" min="1" max="10" value="2"></div></div>' +
    '<div class="field"><label for="qf-desc">Short description</label><input id="qf-desc" name="description" maxlength="400"></div><label class="check"><input type="checkbox" name="publish" checked> Publish now, so it can be assigned</label>' +
    '<div class="dlg-foot"><button type="button" data-act="closeDlg">Cancel</button><button class="primary" type="submit">Upload quiz</button></div></form>');
}
function onQuizFile(input) {
  var box = $('#qf-preview'), file = input.files[0]; S.qfile = null;
  readTable(file).then(function (rows) {
    var m = mapRows(rows, QUIZ_FIELDS), missing = Object.keys(m.idx).filter(function (k) { return m.idx[k] < 0; });
    if (missing.length) throw new Error('These columns are missing: ' + missing.map(function (k) { return QUIZ_HEAD[['text', 'a', 'b', 'c', 'd', 'correct'].indexOf(k)]; }).join(', ') + '. Use the template.');
    var qs = m.rows.filter(function (r) { return r.text; }), bad = [];
    qs.forEach(function (r, n) { if (!/^(option\s*)?[abcd1-4]$/i.test(r.correct) && [r.a, r.b, r.c, r.d].map(function (x) { return x.toLowerCase(); }).indexOf(r.correct.toLowerCase()) < 0) bad.push(n + 2); if (!r.a || !r.b || !r.c || !r.d) bad.push(n + 2); });
    if (bad.length) throw new Error('Check rows ' + bad.slice(0, 8).join(', ') + ': each needs four options and a correct option of A, B, C or D.');
    S.qfile = qs;
    if (!$('#qf-title').value) $('#qf-title').value = file.name.replace(/\.(xlsx|csv)$/i, '').replace(/^(sample\s+)?quiz\s*[-:]\s*/i, '').replace(/[_]+/g, ' ').trim();
    box.innerHTML = '<div class="card"><b>' + plural(qs.length, 'question') + ' ready.</b> First one:<p style="margin:6px 0 0">' + esc(qs[0].text) + '</p><p class="small muted" style="margin:0">A) ' + esc(qs[0].a) + ' · B) ' + esc(qs[0].b) + ' · C) ' + esc(qs[0].c) + ' · D) ' + esc(qs[0].d) + ' · correct: ' + esc(qs[0].correct) + '</p></div>';
  }).catch(function (e) { box.innerHTML = '<p class="msg err" role="alert">' + esc(e.message) + '</p>'; });
}
function quizView(id) {
  call('quizDetail', { id: id }).then(function (d) {
    openDialog(d.quiz.title, '<p class="muted">' + plural(d.questions.length, 'question') + ' · pass mark ' + d.quiz.passPct + '% · ' + plural(d.quiz.attempts, 'try', 'tries') + '</p>' + d.questions.map(function (q, n) {
      return '<div class="review-item"><b>' + (n + 1) + '. ' + esc(q.text) + '</b><ol type="A" style="margin:6px 0 0">' + q.options.map(function (o, k) { return '<li' + ('ABCD'[k] === q.correct ? ' style="font-weight:700"' : '') + '>' + esc(o) + ('ABCD'[k] === q.correct ? ' ✓' : '') + '</li>'; }).join('') + '</ol></div>';
    }).join('') + '<div class="dlg-foot"><button type="button" data-act="exportQuiz" data-id="' + esc(id) + '">Download as Excel</button><button type="button" class="primary" data-act="closeDlg">Close</button></div>');
    S.lastQuiz = d;
  }).catch(fail);
}

// ---- batches
function viewBatches() {
  var b = S.data.batches || [], byId = {}; (S.data.people || []).forEach(function (p) { byId[p.id] = p; });
  return '<div class="head"><div><h1>Batches</h1><p class="muted" style="margin:0">A batch is a group of learners with their trainer. Assign quizzes to a whole batch at once.</p></div><button type="button" class="primary" data-act="batchDialog">New batch</button></div>' +
    (b.length ? '<div class="stamps">' + b.map(function (x) {
      return '<article class="stamp-card"><h3 style="padding:0">' + esc(x.name) + '</h3><div class="meta">Trainer: ' + esc(x.trainerIds.map(function (t) { return byId[t] ? byId[t].name : ''; }).filter(Boolean).join(', ') || 'none yet') + '<br>' + plural(x.memberIds.length, 'learner') + ' · created ' + esc(fdate(x.createdOn)) + '</div>' +
        '<div class="go row-btns"><button type="button" class="sm" data-act="batchDialog" data-id="' + esc(x.id) + '">Edit</button><button type="button" class="sm primary" data-act="assignBatch" data-id="' + esc(x.id) + '">Assign a quiz</button></div></article>';
    }).join('') + '</div>' : '<div class="card empty">No batches yet.</div>');
}
function pickList(id, people, chosen, name) {
  return '<input type="search" placeholder="Search by name, district or role" data-filter-list="#' + id + '" aria-label="Search the list" style="margin-bottom:6px"><div class="pick-list" id="' + id + '">' + (people.length ? people.map(function (p) {
    return '<label class="check"><input type="checkbox" name="' + name + '" value="' + esc(p.id) + '"' + (chosen.indexOf(p.id) >= 0 ? ' checked' : '') + '> ' + esc(p.name) + ' <span class="small muted">' + esc([p.district, p.jobRole].filter(Boolean).join(' · ')) + '</span></label>';
  }).join('') : '<p class="muted">Nobody here yet.</p>') + '</div>';
}
function batchDialog(id) {
  var b = (S.data.batches || []).filter(function (x) { return x.id === id; })[0] || { name: '', trainerIds: [], memberIds: [] }, ppl = (S.data.people || []).filter(function (p) { return p.status === 'active'; });
  openDialog(id ? 'Edit batch' : 'New batch', '<form data-form="batch"><input type="hidden" name="id" value="' + esc(id || '') + '"><div class="field"><label for="bf-name">Batch name</label><input id="bf-name" name="name" value="' + esc(b.name) + '" required maxlength="80"></div>' +
    '<fieldset class="field" style="border:none;padding:0"><legend><b>Trainers</b></legend>' + pickList('bf-t', ppl.filter(function (p) { return p.role === 'trainer'; }), b.trainerIds, 'trainerIds') + '</fieldset>' +
    '<fieldset class="field" style="border:none;padding:0"><legend><b>Learners</b></legend>' + pickList('bf-m', ppl.filter(function (p) { return p.role === 'user'; }), b.memberIds, 'memberIds') + '</fieldset>' +
    '<div class="dlg-foot"><button type="button" data-act="closeDlg">Cancel</button><button class="primary" type="submit">Save batch</button></div></form>');
}

// ---- assign
function viewAssign() {
  var qs = (S.data.quizzes || []).filter(function (q) { return q.status === 'published'; }), ppl = (S.data.people || []).filter(function (p) { return p.status === 'active' && p.role !== 'admin'; }), b = S.data.batches || [], how = S.assignHow || (S.assignBatch ? 'batch' : 'batch');
  var trainers = ppl.filter(function (p) { return p.role === 'trainer'; });
  if (!qs.length) return '<div class="card empty"><h2>Nothing to assign yet</h2><p>Upload and publish a quiz first.</p><button type="button" class="primary" data-act="tab" data-id="quizzes">Go to quizzes</button></div>';
  var radio = function (v, label) { return '<label class="check"><input type="radio" name="how" value="' + v + '" data-change="assignHow"' + (how === v ? ' checked' : '') + '> ' + label + '</label>'; };
  return '<h1>Assign quizzes</h1><form data-form="assign" class="card"><fieldset class="field" style="border:none;padding:0"><legend><b>1. Which quizzes?</b></legend>' + qs.map(function (q) { return '<label class="check"><input type="checkbox" name="quizIds" value="' + esc(q.id) + '"' + (qs.length === 1 ? ' checked' : '') + '> ' + esc(q.title) + ' <span class="small muted">' + plural(q.count, 'question') + '</span></label>'; }).join('') + '</fieldset>' +
    '<fieldset class="field" style="border:none;padding:0"><legend><b>2. Who?</b></legend><div class="chips">' + radio('batch', 'A batch') + radio('pick', 'Pick people') + radio('list', 'Paste or upload a list') + '</div>' +
    (how === 'batch' ? '<div class="field"><label for="as-b">Batch</label><select id="as-b" name="batchId">' + b.map(function (x) { return '<option value="' + esc(x.id) + '"' + (S.assignBatch === x.id ? ' selected' : '') + '>' + esc(x.name) + ' (' + plural(x.memberIds.length, 'learner') + ')</option>'; }).join('') + '</select></div>' : '') +
    (how === 'pick' ? pickList('as-p', ppl, [], 'userIds') : '') +
    (how === 'list' ? '<div class="field"><label for="as-l">Emails or phone numbers, one per line <span class="hint">or upload an Excel/CSV file; the first column is used</span></label><textarea id="as-l" name="list" rows="6"></textarea><input type="file" accept=".xlsx,.csv" data-change="assignFile" aria-label="Upload a list" style="margin-top:6px"></div>' : '') +
    '</fieldset><div class="grid2"><div class="field"><label for="as-d"><b>3. Target completion date</b></label><input id="as-d" type="date" name="dueDate" min="' + today() + '" value="' + addDays(today(), 14) + '" required></div>' +
    '<div class="field"><label for="as-t">Responsible trainer <span class="hint">optional; a batch uses its own trainer</span></label><select id="as-t" name="trainerId"><option value="">' + (how === 'batch' ? 'The batch trainer' : 'None') + '</option>' + trainers.map(function (t) { return '<option value="' + esc(t.id) + '">' + esc(t.name) + '</option>'; }).join('') + '</select></div></div>' +
    '<p class="small muted">Learners get a reminder every 3 days until they finish. Assigning again only moves the target date; nobody gets a quiz twice.</p><button class="primary" type="submit">Assign</button></form>';
}
function matchList(text) {
  var byKey = {}, miss = [], ids = [];
  (S.data.people || []).forEach(function (p) { if (p.email) byKey[p.email.toLowerCase()] = p.id; var d = String(p.phone).replace(/\D/g, ''); if (d.length >= 10) byKey[d.slice(-10)] = p.id; });
  String(text).split(/[\n,;]+/).map(function (s) { return s.trim(); }).filter(Boolean).forEach(function (s) {
    var k = s.indexOf('@') > 0 ? s.toLowerCase() : s.replace(/\D/g, '').slice(-10), id = byKey[k];
    if (id) { if (ids.indexOf(id) < 0) ids.push(id); } else miss.push(s);
  });
  return { ids: ids, miss: miss };
}

// ---- talent management
function viewTalent() {
  var o = S.data.topts, t = S.data.talent; if (!o) return '';
  var res = t.results;
  return '<div class="head"><div><h1>Talent management</h1><p class="muted" style="margin:0">Pick the completed trainings a role needs. People who completed them are ranked by how many they match and their average score.</p></div></div>' +
    '<form data-form="talent" class="card"><fieldset class="field" style="border:none;padding:0"><legend><b>Completed trainings</b></legend><div class="chips">' + (o.trainings.length ? o.trainings.map(function (x) { return '<button type="button" class="chip" data-act="pickTraining" data-id="' + esc(x) + '" aria-pressed="' + (t.picked.indexOf(x) >= 0) + '">' + esc(x) + '</button>'; }).join('') : '<span class="muted">No trainings yet.</span>') + '</div>' +
    '<div class="chips" style="margin-top:10px" role="group" aria-label="Match"><button type="button" class="chip" data-act="talentMode" data-id="all" aria-pressed="' + (t.mode === 'all') + '">Must have all of them</button><button type="button" class="chip" data-act="talentMode" data-id="any" aria-pressed="' + (t.mode === 'any') + '">Any of them</button></div></fieldset>' +
    '<div class="grid2"><div class="field"><label for="tf-ed">Minimum education</label><select id="tf-ed" name="education"><option value="">Any</option>' + o.education.map(function (e) { return '<option' + (t.education === e ? ' selected' : '') + '>' + e + '</option>'; }).join('') + '</select></div>' +
    '<div class="field"><label for="tf-st">State</label><select id="tf-st" name="state"><option value="">Any</option>' + o.states.map(function (e) { return '<option' + (t.state === e ? ' selected' : '') + '>' + esc(e) + '</option>'; }).join('') + '</select></div>' +
    '<div class="field"><label for="tf-di">District contains</label><input id="tf-di" name="district" value="' + esc(t.district || '') + '"></div>' +
    '<div class="field"><label for="tf-sk">Work skill contains</label><input id="tf-sk" name="skill" list="tf-skills" value="' + esc(t.skill || '') + '"><datalist id="tf-skills">' + o.skills.map(function (s) { return '<option value="' + esc(s) + '">'; }).join('') + '</datalist></div>' +
    '<div class="field"><label for="tf-ro">Current role contains</label><input id="tf-ro" name="jobRole" value="' + esc(t.jobRole || '') + '"></div>' +
    '<div class="field"><label for="tf-min">Minimum average score (%)</label><input id="tf-min" name="minPct" type="number" min="0" max="100" value="' + esc(t.minPct || 0) + '"></div></div>' +
    '<button class="primary" type="submit">Find people</button></form>' +
    (res ? '<div class="card"><div class="head"><h2>' + plural(t.total, 'person', 'people') + ' found</h2><div class="row-btns"><button type="button" data-act="talentExport">Download CSV</button><button type="button" class="primary" data-act="shortlistDialog">Save checked as shortlist</button></div></div>' +
      (res.length ? '<div class="table-wrap"><table><thead><tr><th><span class="sr">Choose</span></th><th>Name</th><th>Matched trainings</th><th class="num">Average score</th><th>Education</th><th>State / District</th><th>Skills</th><th>Role</th></tr></thead><tbody>' + res.map(function (r, n) {
        return '<tr><td><input type="checkbox" class="tl-pick" value="' + esc(r.id) + '"' + (n < 10 ? ' checked' : '') + ' aria-label="Choose ' + esc(r.name) + '"></td><td><b>' + esc(r.name) + '</b><div class="small muted">' + esc(r.role) + '</div></td><td>' + (r.matched.map(function (m) { return '<span class="tag">' + esc(m) + '</span>'; }).join('') || '–') + '<div class="small muted">' + plural(r.completed, 'training') + ' completed in all</div></td>' +
          '<td class="num">' + pct(r.avgPct) + '</td><td>' + esc(r.education) + '</td><td>' + esc([r.state, r.district].filter(Boolean).join(' / ')) + '</td><td class="small">' + esc(r.skills.join(', ')) + '</td><td>' + esc(r.jobRole) + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '<div class="empty">Nobody matches yet. Try "Any of them", or fewer filters.</div>') + '</div>' : '') +
    '<div class="card"><h2>Saved shortlists</h2>' + ((S.data.shortlists || []).length ? S.data.shortlists.map(function (s) {
      return '<div class="review-item"><div class="head" style="margin:0"><div><b>' + esc(s.name) + '</b>' + (s.role ? ' · for ' + esc(s.role) : '') + '<div class="small muted">' + esc(fdate(s.createdOn)) + ' · ' + plural(s.people.length, 'person', 'people') + ' · ' + esc((s.criteria.trainings || []).join(', ')) + '</div></div>' +
        '<div class="row-btns"><button type="button" class="sm" data-act="shortlistExport" data-id="' + esc(s.id) + '">Download</button><button type="button" class="sm danger" data-act="shortlistDelete" data-id="' + esc(s.id) + '">Delete</button></div></div><div>' + s.people.map(function (p) { return '<span class="tag">' + esc(p.name) + '</span>'; }).join('') + '</div></div>';
    }).join('') : '<p class="muted">None yet. Find people above, tick them, and save them as a shortlist for a role.</p>') + '</div>';
}

// ---------------------------------------------------------------- super admin
function viewOverview() {
  var d = S.data.overview; if (!d) return '';
  var k = d.kpis;
  return '<div class="head"><div><h1>All organizations</h1><p class="muted" style="margin:0">' + esc(fdate(d.today)) + ' · ' + (d.env === 'production' ? 'Production portal' : 'Test portal') + '</p></div><div class="row-btns"><button type="button" class="primary" data-act="orgDialog">New organization</button></div></div>' +
    kpis([['Organizations', k.orgs], ['Learners', k.learners], ['Trainers', k.trainers], ['Completion', pct(k.completionPct)], ['Overdue', k.overdue], ['Average best score', pct(k.avgPct)]]) +
    '<div class="cols"><div class="card"><h3>All trainings by status</h3>' + segBar(d.split, 'osplit') + '</div><div class="card"><h3>Completions, last 14 days</h3>' + columns(d.trend, 'otrend') + '</div></div>' +
    '<div class="card"><h2>Organizations</h2><p class="small muted">Each organization\'s data is kept apart. Admins only ever see their own organization.</p>' + (d.orgs.length ? '<div class="table-wrap"><table><thead><tr><th>Organization</th><th>Admins</th><th class="num">Learners</th><th class="num">Trainers</th><th class="num">Completed</th><th class="num">Overdue</th><th></th></tr></thead><tbody>' + d.orgs.map(function (o) {
      return '<tr><td><b>' + esc(o.name) + '</b>' + (o.status !== 'active' ? ' <span class="pill"><i style="background:var(--neutral)"></i>Paused</span>' : '') + '<div class="small muted">since ' + esc(fdate(o.createdOn)) + '</div>' + (o.pendingAdminChanges ? '<div class="small"><b>' + plural(o.pendingAdminChanges, 'admin profile change') + ' to approve</b> (Open, then People)</div>' : '') + '</td><td class="small">' + (o.admins.map(function (a) { return esc(a.name) + ' (' + esc(a.email) + ')'; }).join('<br>') || '<span class="muted">none yet</span>') + '</td>' +
        '<td class="num">' + o.learners + '</td><td class="num">' + o.trainers + '</td><td class="num">' + o.completed + ' / ' + o.assigned + '</td><td class="num">' + o.overdue + '</td>' +
        '<td><div class="row-btns"><button type="button" class="sm primary" data-act="openOrg" data-id="' + esc(o.id) + '">Open</button><button type="button" class="sm" data-act="adminDialog" data-id="' + esc(o.id) + '">Add admin</button><button type="button" class="sm ghost" data-act="orgDialog" data-id="' + esc(o.id) + '">Rename or pause</button></div></td></tr>';
    }).join('') + '</tbody></table></div>' : '<p class="muted">No organizations yet.</p>') + '</div>' +
    '<div class="card"><div class="head"><h2>Backups</h2><button type="button" data-act="backupNow">Back up now</button></div><p class="small muted">A copy of the data Sheet is saved to Google Drive every evening and just after each quiz deadline. Copies stay encrypted. The newest ' + 60 + ' are kept.</p>' +
    (d.backups.length ? '<ul>' + d.backups.map(function (b) { return '<li>' + esc(b.name) + '</li>'; }).join('') + '</ul>' : '<p class="muted">No backups yet. The first one runs this evening.</p>') + '</div>';
}
function viewAudit() {
  var l = S.data.audit || [];
  return '<h1>Activity log</h1><p class="muted">The latest 200 actions. Kept for 180 days.</p>' + (l.length ? '<div class="table-wrap"><table><thead><tr><th>When (UTC)</th><th>Organization</th><th>Action</th><th>Detail</th></tr></thead><tbody>' + l.map(function (a) { return '<tr><td class="nowrap small">' + esc(a.at.replace('T', ' ').slice(0, 16)) + '</td><td>' + esc(a.org) + '</td><td>' + esc(a.action) + '</td><td class="small">' + esc(a.detail) + '</td></tr>'; }).join('') + '</tbody></table></div>' : '<p class="muted">Nothing yet.</p>');
}

// ---------------------------------------------------------------- profile
function historyTable(h) {
  if (!h.length) return '<p class="muted">No trainings completed here yet.</p>';
  return '<div class="table-wrap"><table><thead><tr><th>Training</th><th>Completed</th><th class="num">Score</th><th>Earned as</th></tr></thead><tbody>' + h.map(function (x) {
    return '<tr><td>' + esc(x.title) + '</td><td class="nowrap">' + esc(fdate(x.completedOn)) + '</td><td class="num">' + pct(x.pct) + '</td><td>' + esc(x.earnedAs) + '</td></tr>'; }).join('') + '</tbody></table></div>';
}
var FIELD_LABELS = { firstName: 'First name', lastName: 'Last name', phone: 'Phone', email: 'Email', education: 'Education', skills: 'Work skills', otherTrainings: 'Trainings completed elsewhere', state: 'State', district: 'District', board: 'Board', jobRole: 'Role (job)' };
function showVal(v) { return Array.isArray(v) ? (v.join(', ') || '–') : (v === '' || v === undefined || v === null ? '–' : v); }
function changeTable(r) {
  return '<div class="table-wrap"><table><thead><tr><th>Field</th><th>Now</th><th>Asked for</th></tr></thead><tbody>' + Object.keys(r.changes).map(function (k) {
    return '<tr><td>' + esc(FIELD_LABELS[k] || k) + '</td><td>' + esc(showVal(r.before[k])) + '</td><td><b>' + esc(showVal(r.changes[k])) + '</b></td></tr>'; }).join('') + '</tbody></table></div>';
}
function requestCard(r) {
  if (!r) return '';
  if (r.status === 'pending') return '<div class="reminder" role="note"><span aria-hidden="true">⏳</span><div><b>Waiting for approval</b> since ' + esc(fdate(r.createdOn)) + '. Your profile changes when your admin approves.' + changeTable(r) + '<button type="button" class="sm" data-act="cancelRequest" style="margin-top:8px">Cancel this request</button></div></div>';
  if (r.status === 'rejected') return '<div class="card"><b>Your last change request was not approved</b> (' + esc(fdate(r.decidedOn)) + ').' + (r.reason ? '<p style="margin:6px 0 0">Reason: ' + esc(r.reason) + '</p>' : '') + '<p class="small muted" style="margin:6px 0 0">You can send a new request below.</p></div>';
  return '<p class="small muted">Your last change was approved on ' + esc(fdate(r.decidedOn)) + '.</p>';
}
function profileForm(p) {
  var f = function (name, label, val, type, extra) { return '<div class="field"><label for="mp-' + name + '">' + label + '</label><input id="mp-' + name + '" name="' + name + '" type="' + (type || 'text') + '" value="' + esc(val || '') + '"' + (extra || '') + '></div>'; };
  return '<form data-form="myProfile"><h3>Update my profile</h3><div class="grid2">' + f('firstName', 'First name', p.firstName, 'text', ' required maxlength="60"') + f('lastName', 'Last name', p.lastName, 'text', ' maxlength="60"') +
    f('phone', 'Mobile number', p.phone, 'tel', ' inputmode="tel"') + f('email', 'Email', p.email, 'email') +
    '<div class="field"><label for="mp-education">Education</label><select id="mp-education" name="education"><option value="">Not given</option>' + EDUCATION.map(function (e) { return '<option' + (p.education === e ? ' selected' : '') + '>' + e + '</option>'; }).join('') + '</select></div>' +
    f('state', 'State', p.state) + f('district', 'District', p.district) + f('board', 'Board', p.board) + f('jobRole', 'Role (job)', p.jobRole) + '</div>' +
    f('skills', 'Work skills <span class="hint">separate with commas</span>', p.skills.join(', ')) + f('otherTrainings', 'Trainings completed elsewhere <span class="hint">separate with commas</span>', p.otherTrainings.join(', ')) +
    '<div class="field"><label for="mp-note">Note for your admin <span class="hint">optional, for example why your name changed</span></label><input id="mp-note" name="note" maxlength="300"></div>' +
    '<p class="small muted">' + (S.me.role === 'admin' ? 'The super admin approves changes to an admin\'s profile.' : 'Your admin approves changes before they show.') + ' Your training history stays on your record even if your name changes. Changing your email or mobile changes how you sign in.</p><button class="primary" type="submit">Send for approval</button></form>';
}
function viewProfile() {
  var p = S.data.profile, me = S.me;
  var themes = THEMES.map(function (t) { return '<button type="button" class="chip" data-act="tryTheme" data-id="' + esc(t.id) + '" aria-pressed="' + (S.themeNow === t.id) + '">' + esc(t.name) + '</button>'; }).join('');
  return '<h1>Profile</h1><div class="cols"><div class="card"><h3>' + esc(me.firstName + ' ' + (me.lastName || '')) + '</h3><p class="muted">' + esc(me.roleName) + ' · ' + esc(me.orgName) + '<br>' + esc(me.email || '') + (me.phone ? ' · ' + esc(me.phone) : '') + '</p>' +
    (p ? requestCard(S.data.request) + profileForm(p) : '') + ((S.data.nameHistory || []).length ? '<p class="small muted" style="margin-top:12px">Earlier names on your record: ' + S.data.nameHistory.map(function (n) { return esc(n.name) + ' (until ' + esc(fdate(n.until)) + ')'; }).join(', ') + '</p>' : '') + '</div>' +
    '<div class="card"><h3>Change password</h3><form data-form="changePw"><div class="field"><label for="cp-cur">Current password</label><input id="cp-cur" name="current" type="password" autocomplete="current-password" required></div>' + pwFields() + '<button type="submit">Change password</button><p class="small muted" style="margin-top:8px">Other devices are signed out when you change it.</p></form></div>' +
    '<div class="card"><h3>Look and feel</h3><p class="small muted">' + (me.theme ? 'You kept this theme.' : 'A new theme is picked each visit.') + ' Tap one to try it.</p><div class="chips">' + themes + '</div><div class="row-btns" style="margin-top:12px"><button type="button" class="sm primary" data-act="lockTheme">Keep this theme</button><button type="button" class="sm" data-act="unlockTheme">Random each visit</button></div>' +
    '<label class="check" style="margin-top:10px"><input type="checkbox" data-change="calm"' + (lget('sp.calm') === '1' ? ' checked' : '') + '> Calm mode (less movement)</label></div></div>';
}

var VIEWS = { home: viewHome, tdash: viewTrainer, report: viewReport, dash: viewDash, people: viewPeople, quizzes: viewQuizzes, batches: viewBatches, assign: viewAssign, talent: viewTalent, overview: viewOverview, audit: viewAudit, profile: viewProfile };

// ---------------------------------------------------------------- dialog
function openDialog(title, html) {
  var d = $('#dlg'); $('#dlg-body').innerHTML = '<h2 id="dlg-title">' + esc(title) + '</h2>' + html;
  if (!d.open) { if (d.showModal) d.showModal(); else d.setAttribute('open', ''); }
  afterRender(); var f = $('#dlg-body input:not([type=hidden]), #dlg-body select, #dlg-body button'); if (f) f.focus();
}
function closeDialog() { var d = $('#dlg'); if (d.open) { if (d.close) d.close(); else d.removeAttribute('open'); } }

// ---------------------------------------------------------------- clicks
function findPerson(id) { return (S.data.people || []).filter(function (x) { return x.id === id; })[0]; }
function busy(btn, on) { if (btn) { btn.disabled = on; if (on) btn.setAttribute('aria-busy', 'true'); else btn.removeAttribute('aria-busy'); } }
var ACTS = {
  home: function () { go(firstTab()); },
  cancelRequest: function () { call('cancelProfileRequest').then(function (r) { S.data.request = r.request; toast('Request cancelled.'); render(); }).catch(fail); },
  approveRequest: function (el) { var id = el.getAttribute('data-id'); busy(el, true); call('decideProfileRequest', { id: id, approve: true }).then(function () { toast('Approved. The profile is updated.'); reload(); }).catch(function (e) { busy(el, false); fail(e); }); },
  rejectRequest: function (el) { openDialog('Turn down this change?', '<form data-form="reject"><input type="hidden" name="id" value="' + esc(el.getAttribute('data-id')) + '"><div class="field"><label for="rj">Reason <span class="hint">the person sees this</span></label><input id="rj" name="reason" maxlength="300" required></div><div class="dlg-foot"><button type="button" data-act="closeDlg">Back</button><button class="primary" type="submit">Turn down</button></div></form>'); },
  loginPage: function (el) { CONFIG.page = el.getAttribute('data-id'); render(); },
  tab: function (el) { closeDialog(); go(el.getAttribute('data-id')); },
  signOut: function () { call('logout').catch(function () { /* signs out locally anyway */ }); signOutLocal(); },
  startQuiz: function (el) { startQuiz(el.getAttribute('data-id')); },
  answer: function (el) { var q = S.quiz; q.answers[q.questions[q.i].id] = el.getAttribute('data-id'); saveQuiz(); render(); var b = $('.opt[aria-checked="true"]'); if (b) b.focus(); },
  qPrev: function () { S.quiz.i = Math.max(0, S.quiz.i - 1); saveQuiz(); render(); },
  qNext: function () { S.quiz.i = Math.min(S.quiz.questions.length - 1, S.quiz.i + 1); saveQuiz(); render(); var t = $('.qtext'); if (t) t.focus(); },
  qJump: function (el) { S.quiz.i = +el.getAttribute('data-id'); saveQuiz(); render(); },
  qFinish: function () {
    var q = S.quiz, left = q.questions.length - Object.keys(q.answers).length;
    if (q.sending && q.sending.indexOf('kept') < 0) return;
    if (left) openDialog('Submit now?', '<p>' + plural(left, 'question is', 'questions are') + ' not answered yet. ' + (left === 1 ? 'It counts' : 'They count') + ' as wrong.</p><div class="dlg-foot"><button type="button" data-act="closeDlg">Go back</button><button type="button" class="primary" data-act="qSubmit">Submit anyway</button></div>');
    else submitQuiz(0);
  },
  qSubmit: function () { closeDialog(); submitQuiz(0); },
  leaveQuiz: function () { clearInterval(S.timer); toast('Your answers are saved on this device.' + (S.quiz.deadline ? ' The timer keeps running.' : '')); S.quiz = null; go('home'); },
  backHome: function () { var q = S.quiz; S.justStamped = q && q.result && q.result.passed ? q.assignmentId : ''; S.quiz = null; go('home'); },
  review: function (el) { var id = el.getAttribute('data-id'); call('review', { assignmentId: id }).then(function (r) { S.quiz = S.quiz || { assignmentId: id }; S.quiz.result = null; S.quiz.review = r; render(); }).catch(fail); },
  toggleTable: function (el) { var k = 'tbl' + el.getAttribute('data-id'); S[k] = !S[k]; render(); },
  filter: function (el) { S.filter = el.getAttribute('data-id'); render(); },
  followUp: function (el) { followUpDialog(el.getAttribute('data-id')); },
  print: function () { window.print(); },
  closeDlg: function () { closeDialog(); },
  exportDash: function () {
    call('listPeople').then(function (d) {
      var rows = [['Name', 'Access', 'Phone', 'Email', 'Education', 'State', 'District', 'Board', 'Role', 'Work skills', 'Trainings assigned', 'Trainings completed', 'Completion status']];
      d.people.forEach(function (p) { rows.push([p.name, ROLE_NAMES[p.role], p.phone, p.email, p.education, p.state, p.district, p.board, p.jobRole, p.skills.join('; '), p.trainingsAssigned.join('; '), p.trainingsCompleted.join('; '), p.completion]); });
      downloadCsv('progress-' + today() + '.csv', rows);
    }).catch(fail);
  },
  addPerson: function () { openDialog('Add a person', personForm(null, true)); },
  editPerson: function (el) { var p = findPerson(el.getAttribute('data-id')); openDialog('Edit ' + p.name, personForm(p, false)); },
  personMenu: function (el) { personMenu(el.getAttribute('data-id')); },
  resetPw: function (el) { var p = findPerson(el.getAttribute('data-id')); openDialog('New starting password for ' + p.name, '<form data-form="resetPw"><input type="hidden" name="id" value="' + esc(p.id) + '"><div class="field"><label for="rp">Starting password</label><input id="rp" name="password" value="' + esc(genPassword()) + '" autocomplete="off"></div><p class="small muted">Their old password stops working and they are signed out everywhere.</p><div class="dlg-foot"><button type="button" data-act="closeDlg">Cancel</button><button class="primary" type="submit">Set password</button></div></form>'); },
  togglePerson: function (el) {
    var p = findPerson(el.getAttribute('data-id')), to = p.status === 'active' ? 'paused' : 'active';
    call('setPersonStatus', { id: p.id, status: to }).then(function () { closeDialog(); toast(p.name + (to === 'paused' ? ' is paused and cannot sign in.' : ' can sign in again.'), false, 'Undo', function () { call('setPersonStatus', { id: p.id, status: to === 'paused' ? 'active' : 'paused' }).then(reload).catch(fail); }); reload(); }).catch(fail);
  },
  exportPerson: function (el) { var p = findPerson(el.getAttribute('data-id')); call('exportPerson', { id: p.id }).then(function (d) { download('data-' + p.name.replace(/\W+/g, '-') + '.json', JSON.stringify(d, null, 2), 'application/json'); }).catch(fail); },
  deletePerson: function (el) { var p = findPerson(el.getAttribute('data-id')); openDialog('Delete ' + p.name + '?', '<p>This removes their account, their quiz results and their name from the activity log. It cannot be undone. To stop someone signing in but keep their results, pause the account instead.</p><form data-form="deletePerson"><input type="hidden" name="id" value="' + esc(p.id) + '"><div class="field"><label for="dp">Type DELETE to confirm</label><input id="dp" name="confirm" autocomplete="off"></div><div class="dlg-foot"><button type="button" data-act="closeDlg">Keep</button><button class="danger" type="submit">Delete for good</button></div></form>'); },
  uploadPeople: function () {
    openDialog('Upload a list of people', '<form data-form="peopleUpload"><div class="field"><label for="pu-file">Excel file <span class="hint">.xlsx or .csv. Use the template so the columns match.</span></label><input id="pu-file" type="file" accept=".xlsx,.csv" data-change="peopleFile" required></div><div id="pu-preview"></div>' +
      '<div class="field"><label for="pu-pw">Starting password for everyone in this file <span class="hint">they choose their own at first sign-in</span></label><input id="pu-pw" name="password" value="' + esc(genPassword()) + '" autocomplete="off"></div>' +
      '<div class="dlg-foot"><button type="button" data-act="peopleTemplate">Template</button><button type="button" data-act="closeDlg">Cancel</button><button class="primary" type="submit">Upload</button></div></form>');
  },
  peopleTemplate: function () { download('people-template.xlsx', writeXlsx([PEOPLE_HEAD, ['Priya', 'Singh', '98765 43210', 'priya@example.org', 'User', 'Graduate', 'MS Excel, Data entry', 'First Aid Basics', 'Madhya Pradesh', 'Bhopal', 'CBSE', 'Data entry operator', 'Bhopal Batch 1'], ['Neha', 'Sharma', '98765 43211', 'neha@example.org', 'Trainer', 'Post Graduate', 'Coaching', '', 'Madhya Pradesh', 'Bhopal', 'CBSE', 'Trainer', 'Bhopal Batch 1']], 'People'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); },
  quizTemplate: function () { download('quiz-template.xlsx', writeXlsx([QUIZ_HEAD, ['Which of these is the strongest password?', 'password123', 'Blue-River-Lamp-42!', 'Rahul1990', '123456', 'B'], ['How many metres are in 1 kilometre?', '100', '10', '1000', '10000', 'C']], 'Quiz'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); },
  uploadQuiz: function () { uploadQuizDialog(); },
  viewQuiz: function (el) { quizView(el.getAttribute('data-id')); },
  exportQuiz: function () { var d = S.lastQuiz; download(d.quiz.title.replace(/[^\w ]+/g, '').trim() + '.xlsx', writeXlsx([QUIZ_HEAD].concat(d.questions.map(function (q) { return [q.text].concat(q.options, [q.correct]); })), 'Quiz'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); },
  quizStatus: function (el) { var to = el.getAttribute('data-to'), id = el.getAttribute('data-id'); call('setQuizStatus', { id: id, status: to }).then(function () { toast({ published: 'Published. You can assign it now.', draft: 'Hidden from learners.', archived: 'Archived. It no longer shows on dashboards.' }[to]); reload(); }).catch(fail); },
  batchDialog: function (el) { batchDialog(el.getAttribute('data-id')); },
  assignBatch: function (el) { S.assignBatch = el.getAttribute('data-id'); S.assignHow = 'batch'; go('assign'); },
  pickTraining: function (el) { var t = S.data.talent, x = el.getAttribute('data-id'), i = t.picked.indexOf(x); if (i >= 0) t.picked.splice(i, 1); else t.picked.push(x); el.setAttribute('aria-pressed', String(i < 0)); },
  talentMode: function (el) { S.data.talent.mode = el.getAttribute('data-id'); $$('[data-act="talentMode"]').forEach(function (b) { b.setAttribute('aria-pressed', String(b === el)); }); },
  talentExport: function () {
    var rows = [['Name', 'Access', 'Matched trainings', 'Average score', 'Trainings completed', 'Education', 'State', 'District', 'Board', 'Work skills', 'Role', 'Phone', 'Email']];
    S.data.talent.results.forEach(function (r) { rows.push([r.name, r.role, r.matched.join('; '), r.avgPct === null ? '' : r.avgPct, r.completed, r.education, r.state, r.district, r.board, r.skills.join('; '), r.jobRole, r.phone, r.email]); });
    downloadCsv('talent-' + today() + '.csv', rows);
  },
  shortlistDialog: function () {
    var n = $$('.tl-pick:checked').length; if (!n) return toast('Tick at least one person first.', true);
    openDialog('Save shortlist (' + plural(n, 'person', 'people') + ')', '<form data-form="shortlist"><div class="field"><label for="sl-n">Shortlist name</label><input id="sl-n" name="name" required maxlength="80" value="Shortlist ' + esc(fdate(today())) + '"></div><div class="field"><label for="sl-r">For which role?</label><input id="sl-r" name="role" maxlength="80" placeholder="For example: Team leader"></div><div class="dlg-foot"><button type="button" data-act="closeDlg">Cancel</button><button class="primary" type="submit">Save</button></div></form>');
    S.slPick = $$('.tl-pick:checked').map(function (c) { return c.value; });
  },
  shortlistExport: function (el) { var s = S.data.shortlists.filter(function (x) { return x.id === el.getAttribute('data-id'); })[0]; downloadCsv('shortlist-' + s.name.replace(/\W+/g, '-') + '.csv', [['Name', 'Phone', 'Email', 'Role', 'Trainings']].concat(s.people.map(function (p) { return [p.name, p.phone, p.email, s.role, (s.criteria.trainings || []).join('; ')]; }))); },
  shortlistDelete: function (el) { call('deleteShortlist', { id: el.getAttribute('data-id') }).then(function () { toast('Shortlist deleted.'); go('talent'); }).catch(fail); },
  openOrg: function (el) { S.orgId = el.getAttribute('data-id'); S.data = { overview: S.data.overview }; go('dash'); },
  orgDialog: function (el) {
    var id = el.getAttribute('data-id'), o = S.orgs.filter(function (x) { return x.id === id; })[0] || { name: '', status: 'active' };
    openDialog(id ? 'Organization' : 'New organization', '<form data-form="org"><input type="hidden" name="id" value="' + esc(id || '') + '"><div class="field"><label for="of-n">Name</label><input id="of-n" name="name" value="' + esc(o.name) + '" required maxlength="100"></div>' +
      (id ? '<label class="check"><input type="checkbox" name="paused"' + (o.status === 'paused' ? ' checked' : '') + '> Paused (nobody in it can sign in)</label>' : '<p class="small muted">Next, add its first admin.</p>') + '<div class="dlg-foot"><button type="button" data-act="closeDlg">Cancel</button><button class="primary" type="submit">Save</button></div></form>');
  },
  adminDialog: function (el) {
    var id = el.getAttribute('data-id');
    openDialog('Add an admin', '<form data-form="admin"><input type="hidden" name="orgId" value="' + esc(id) + '"><div class="grid2"><div class="field"><label for="ad-f">First name</label><input id="ad-f" name="firstName" required></div><div class="field"><label for="ad-l">Last name</label><input id="ad-l" name="lastName"></div>' +
      '<div class="field"><label for="ad-e">Email</label><input id="ad-e" name="email" type="email" required></div><div class="field"><label for="ad-p">Phone</label><input id="ad-p" name="phone" type="tel"></div></div>' +
      '<div class="field"><label for="ad-pw">Starting password</label><input id="ad-pw" name="password" value="' + esc(genPassword()) + '" autocomplete="off"></div><div class="dlg-foot"><button type="button" data-act="closeDlg">Cancel</button><button class="primary" type="submit">Add admin</button></div></form>');
  },
  backupNow: function (el) { busy(el, true); call('backupNow').then(function (b) { toast('Backup saved: ' + b.name); reload(); }).catch(function (e) { busy(el, false); fail(e); }); },
  tryTheme: function (el) { applyTheme(el.getAttribute('data-id')); render(); },
  lockTheme: function () { call('setTheme', { theme: S.themeNow }).then(function () { S.me.theme = S.themeNow; toast('Theme kept on every device you use.'); render(); }).catch(fail); },
  unlockTheme: function () { call('setTheme', { theme: '' }).then(function () { S.me.theme = ''; toast('A theme will be picked at random on each visit.'); render(); }).catch(fail); }
};
document.addEventListener('click', function (ev) {
  var el = ev.target.closest('[data-act]'); if (!el) return;
  var fn = ACTS[el.getAttribute('data-act')]; if (!fn) return;
  ev.preventDefault(); fn(el, ev);
});
document.addEventListener('keydown', function (ev) { // arrow keys move between options in a quiz
  if (!S.quiz || S.quiz.result || S.quiz.review || !ev.target.classList || !ev.target.classList.contains('opt')) return;
  if (['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'].indexOf(ev.key) < 0) return;
  var opts = $$('.opt'), i = opts.indexOf(ev.target), n = (i + (ev.key === 'ArrowDown' || ev.key === 'ArrowRight' ? 1 : -1) + opts.length) % opts.length;
  ev.preventDefault(); opts[n].focus();
});
document.addEventListener('change', function (ev) {
  var k = ev.target.getAttribute && ev.target.getAttribute('data-change'); if (!k) return;
  if (k === 'quizFile') onQuizFile(ev.target);
  else if (k === 'peopleFile') onPeopleFile(ev.target);
  else if (k === 'assignHow') { S.assignHow = ev.target.value; render(); }
  else if (k === 'assignFile') readTable(ev.target.files[0]).then(function (rows) { var t = $('#as-l'); t.value = rows.map(function (r) { return r[0]; }).filter(function (x) { return x && !/email|phone|mobile/i.test(x); }).join('\n'); }).catch(fail);
  else if (k === 'calm') { lset('sp.calm', ev.target.checked ? '1' : '0'); applyCalm(); }
});
document.addEventListener('input', function (ev) {
  var k = ev.target.getAttribute && ev.target.getAttribute('data-input'); if (!k) return;
  S[k] = ev.target.value; clearTimeout(S.inT);
  S.inT = setTimeout(function () { var pos = ev.target.selectionStart; render(); var el = $('[data-input="' + k + '"]'); if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch (e) { /* select */ } } }, 250);
});
function onPeopleFile(input) {
  var box = $('#pu-preview'); S.pfile = null;
  readTable(input.files[0]).then(function (rows) {
    var m = mapRows(rows, PEOPLE_FIELDS); if (m.idx.firstName < 0) throw new Error('No "First Name" column found. Use the template.');
    if (m.idx.email < 0 && m.idx.phone < 0) throw new Error('The file needs an Email or a Phone column, so people can sign in.');
    var list = m.rows.filter(function (r) { return r.firstName || r.email || r.phone; }), bad = [];
    list.forEach(function (r, n) { if (!r.firstName || (!r.email && !r.phone)) bad.push(n + 2); });
    if (bad.length) throw new Error('Rows ' + bad.slice(0, 10).join(', ') + ' need a first name and an email or phone.');
    S.pfile = list;
    var trainers = list.filter(function (r) { return /trainer/i.test(r.access); }).length;
    box.innerHTML = '<div class="card"><b>' + plural(list.length - trainers, 'learner') + ' and ' + plural(trainers, 'trainer') + ' ready.</b><p class="small muted" style="margin:4px 0 0">First: ' + esc(list[0].firstName + ' ' + list[0].lastName) + ' · ' + esc(list[0].email || list[0].phone) + '</p></div>';
  }).catch(function (e) { box.innerHTML = '<p class="msg err" role="alert">' + esc(e.message) + '</p>'; });
}

// ---------------------------------------------------------------- forms
function formData(form) {
  var o = {};
  $$('input, select, textarea', form).forEach(function (el) {
    if (!el.name || el.type === 'file') return;
    if (el.type === 'checkbox') { if (el.name === 'remember' || el.name === 'publish' || el.name === 'paused') o[el.name] = el.checked; else { o[el.name] = o[el.name] || []; if (el.checked) o[el.name].push(el.value); } }
    else if (el.type === 'radio') { if (el.checked) o[el.name] = el.value; }
    else o[el.name] = el.value;
  });
  return o;
}
var FORMS = {
  login: function (f) {
    if (!f.id || !f.password) return Promise.reject(new Error('Enter your email or mobile number and your password.'));
    return call('login', { id: f.id, password: f.password, remember: !!f.remember, portal: CONFIG.page || 'user' }).then(function (r) {
      S.token = r.token; sset('sp.token', r.token, !!f.remember);
      return call('me').then(function (me) { S.me = me; applyTheme(me.theme); go(firstTab()); });
    });
  },
  changePw: function (f, form) {
    if (f.next !== f.again) return Promise.reject(new Error('The two new passwords are not the same.'));
    return call('changePassword', { current: f.current, next: f.next }).then(function () { S.me.mustChange = false; toast('Password changed.'); form.reset(); if (!S.tab) go(firstTab()); else render(); if (S.tab === '' || !S.data[S.tab]) go(firstTab()); });
  },
  followUp: function (f) { return call('setFollowUp', f).then(function () { closeDialog(); toast('Follow-up saved.'); reload(); }); },
  person: function (f) {
    var person = { firstName: f.firstName, lastName: f.lastName, phone: f.phone, email: f.email, education: f.education, skills: f.skills, otherTrainings: f.otherTrainings, state: f.state, district: f.district, board: f.board, jobRole: f.jobRole };
    return call('savePerson', { id: f.id || undefined, role: f.role, person: person, password: f.password }).then(function () {
      if (f.id) { closeDialog(); toast('Saved.'); } else showSecret('Person added', 'Give ' + f.firstName + ' this starting password:', f.password);
      LOADERS.people().then(render);
    });
  },
  resetPw: function (f) { return call('resetPassword', { id: f.id, password: f.password }).then(function () { showSecret('Starting password set', 'Give them this password:', f.password); }); },
  deletePerson: function (f) { if (f.confirm !== 'DELETE') return Promise.reject(new Error('Type DELETE in capital letters to confirm.')); return call('deletePerson', { id: f.id }).then(function () { closeDialog(); toast('Deleted.'); reload(); }); },
  peopleUpload: function (f) {
    if (!S.pfile) return Promise.reject(new Error('Choose a file that is ready first.'));
    var rows = S.pfile.map(function (r) { return r; });
    return call('importPeople', { rows: rows, password: f.password }).then(function (r) { S.pfile = null; showSecret(plural(r.added, 'person', 'people') + ' added' + (r.batches.length ? ' to ' + r.batches.join(', ') : ''), 'Everyone in the file signs in with their email or phone and this starting password:', f.password); LOADERS.people().then(render); });
  },
  quizUpload: function (f) {
    if (!S.qfile) return Promise.reject(new Error('Choose a quiz file that is ready first.'));
    return call('importQuiz', { title: f.title, description: f.description, passPct: f.passPct, timeLimit: f.timeLimit, attempts: f.attempts, publish: !!f.publish, questions: S.qfile }).then(function (r) { S.qfile = null; closeDialog(); toast('Quiz uploaded with ' + plural(r.count, 'question') + '.'); reload(); });
  },
  batch: function (f) { return call('saveBatch', { id: f.id || undefined, name: f.name, trainerIds: f.trainerIds || [], memberIds: f.memberIds || [] }).then(function () { closeDialog(); toast('Batch saved.'); reload(); }); },
  assign: function (f) {
    var quizIds = f.quizIds || []; if (!quizIds.length) return Promise.reject(new Error('Choose at least one quiz.'));
    var base = { dueDate: f.dueDate, trainerId: f.trainerId || undefined };
    if (f.how === 'batch') { if (!f.batchId) return Promise.reject(new Error('Create a batch first, or pick people.')); base.batchId = f.batchId; }
    else if (f.how === 'pick') base.userIds = f.userIds || [];
    else { var m = matchList(f.list); if (m.miss.length) toast('Not found, so skipped: ' + m.miss.slice(0, 5).join(', ') + (m.miss.length > 5 ? ' and ' + (m.miss.length - 5) + ' more' : ''), true); base.userIds = m.ids; }
    var added = 0, updated = 0;
    return quizIds.reduce(function (p, id) { return p.then(function () { return call('assign', Object.assign({ quizId: id }, base)).then(function (r) { added += r.added; updated += r.updated; }); }); }, Promise.resolve())
      .then(function () { toast('Assigned: ' + added + ' new' + (updated ? ', ' + updated + ' target dates moved' : '') + '.'); S.assignBatch = ''; go('dash'); });
  },
  talent: function (f) {
    var t = S.data.talent; Object.assign(t, { education: f.education, state: f.state, district: f.district, skill: f.skill, jobRole: f.jobRole, minPct: f.minPct });
    return call('talentSearch', { trainings: t.picked, mode: t.mode, education: f.education, state: f.state, district: f.district, skill: f.skill, jobRole: f.jobRole, minPct: f.minPct }).then(function (r) { t.results = r.results; t.total = r.total; render(); });
  },
  shortlist: function (f) { var t = S.data.talent; return call('saveShortlist', { name: f.name, role: f.role, userIds: S.slPick, criteria: { trainings: t.picked, mode: t.mode } }).then(function () { closeDialog(); toast('Shortlist saved.'); return call('listShortlists').then(function (d) { S.data.shortlists = d.shortlists; render(); }); }); },
  org: function (f) { return call('saveOrg', { id: f.id || undefined, name: f.name, status: f.paused ? 'paused' : 'active', orgId: '' }).then(function (r) { closeDialog(); toast('Organization saved.'); go('overview'); if (!f.id) setTimeout(function () { ACTS.adminDialog({ getAttribute: function () { return r.id; } }); }, 400); }); },
  admin: function (f) { return call('createAdmin', { orgId: f.orgId, password: f.password, person: { firstName: f.firstName, lastName: f.lastName, email: f.email, phone: f.phone } }).then(function () { showSecret('Admin added', 'They sign in with ' + f.email + ' and this starting password:', f.password); LOADERS.overview().then(render); }); },
  myProfile: function (f) {
    var changes = {}; Object.keys(FIELD_LABELS).forEach(function (k) { changes[k] = f[k]; });
    return call('requestProfileChange', { changes: changes, note: f.note }).then(function (r) { S.data.request = r.request; toast('Sent. Your admin will review it.'); render(); });
  },
  reject: function (f) { return call('decideProfileRequest', { id: f.id, approve: false, reason: f.reason }).then(function () { closeDialog(); toast('Request turned down. They can see your reason.'); reload(); }); }
};
document.addEventListener('submit', function (ev) {
  var form = ev.target, k = form.getAttribute('data-form'); if (!k || !FORMS[k]) return;
  ev.preventDefault();
  var btn = form.querySelector('[type=submit]'); busy(btn, true);
  FORMS[k](formData(form), form).then(function () { busy(btn, false); }).catch(function (e) { busy(btn, false); fail(e); });
});

boot();
