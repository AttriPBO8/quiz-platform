// Loads the built Apps Script files into a fresh sandbox next to the Google stand-in.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { makeGoogle } = require('./google-mock.js');
const dist = path.join(__dirname, '..', '..', 'apps-script');
const read = (f) => fs.readFileSync(path.join(dist, f), 'utf8');

function load(opts) {
  const G = makeGoogle(Object.assign({ owner: 'owner@test.example', tz: 'Asia/Kolkata' }, opts || {}));
  const ctx = { console: { log() {}, warn() {}, error() {} }, Intl, Date, Math, JSON };
  ['SpreadsheetApp', 'PropertiesService', 'CacheService', 'LockService', 'Utilities', 'Session', 'MailApp', 'DriveApp', 'ScriptApp', 'HtmlService'].forEach((k) => { ctx[k] = G[k]; });
  vm.createContext(ctx);
  for (const f of ['Crypto.gs', 'Themes.gs', 'Code.gs']) vm.runInContext(read(f), ctx, { filename: f });
  G._state.props.SCRYPT_P = '1';
  const T = {
    G, ctx, st: G._state,
    asOwner(fn) { const was = G._state.active; G._state.active = G._state.owner; try { return fn(); } finally { G._state.active = was; } },
    call(action, body, token) { const r = JSON.parse(ctx.api(action, body === undefined ? '' : JSON.stringify(body), token)); return r; },
    ok(action, body, token) { const r = T.call(action, body, token); if (!r.ok) throw new Error(action + ' failed: ' + r.code + ' ' + r.error); return r.data; },
    login(id, pw, portal) { return T.ok('login', { id, password: pw, portal: portal || 'user' }).token; },
    tab(name) { const ss = G.SpreadsheetApp.openById(G._state.props.SHEET_ID); return ss.getSheetByName(name)._data; }
  };
  return T;
}
// A ready portal: set up, sample data in, visitors not signed in as owner.
function ready() {
  const T = load();
  T.asOwner(() => T.ctx.setup());
  const sample = T.asOwner(() => T.ctx.seedSample_());
  T.st.active = '';
  T.sample = sample; T.pw = sample.password;
  T.acct = (name) => sample.accounts.filter((a) => a.name === name)[0].email;
  T.as = (name) => { const a = sample.accounts.filter((x) => x.name === name)[0]; return T.login(a.email, T.pw, { 'Super admin': 'super', 'Admin': 'admin' }[a.role] || 'user'); };
  return T;
}
module.exports = { load, ready, dist };
