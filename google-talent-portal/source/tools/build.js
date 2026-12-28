// Builds the files you paste into Apps Script (dist/) and a browser preview that runs the real
// server code against an in-memory stand-in for Google (preview/index.html).
'use strict';
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const root = path.join(__dirname, '..');
const src = (f) => fs.readFileSync(path.join(root, 'src', f), 'utf8');
const out = path.join(root, '..', 'apps-script');
const prev = path.join(root, '..', 'preview');
fs.mkdirSync(out, { recursive: true });
fs.mkdirSync(prev, { recursive: true });

function bundle(entry, globalName) {
  const r = esbuild.buildSync({
    entryPoints: [path.join(root, 'vendor', entry)], bundle: true, format: 'iife', globalName,
    target: 'es2019', supported: { bigint: true }, legalComments: 'inline', write: false, minify: false
  });
  return r.outputFiles[0].text;
}
const inline = (code) => code.replace(/<\/script/gi, '<\\/script');
const fill = (html, key, value) => { // a function replacement, so "$&" in code is never expanded
  if (html.indexOf(key) < 0) throw new Error('Placeholder missing: ' + key);
  return html.replace(key, () => value);
};

const noble = bundle('entry.js', 'Noble');
const clientLib = bundle('client-entry.js', 'ClientLib');
const header = '// Built from source/src by tools/build.js. Edit the source files, not this file.\n';
const crypto = header + '// @noble/ciphers 1.3.0 and @noble/hashes 1.8.0 (MIT licence), bundled.\n' + noble;
const code = header + src('shared.js') + '\n' + src('Server.js') + '\n' + src('Seed.js');
const themes = src('Themes.js');

let page = src('index.html');
page = fill(page, '/*__STYLE__*/', src('style.css'));
page = fill(page, '/*__SHARED__*/', inline(src('shared.js')));
page = fill(page, '/*__CLIENTLIB__*/', inline('// fflate 0.8.2 (MIT licence): zip reading and writing for .xlsx files\n' + clientLib));
page = fill(page, '/*__APP__*/', inline(src('app.js')));
if (page.indexOf('<?') >= 0) throw new Error('The page contains "<?", which Apps Script would treat as a template tag.');

const manifest = {
  timeZone: 'Asia/Kolkata',
  dependencies: {},
  exceptionLogging: 'STACKDRIVER',
  runtimeVersion: 'V8',
  oauthScopes: [
    'https://www.googleapis.com/auth/spreadsheets',
    'https://www.googleapis.com/auth/drive',
    'https://www.googleapis.com/auth/script.send_mail',
    'https://www.googleapis.com/auth/script.scriptapp',
    'https://www.googleapis.com/auth/userinfo.email'
  ],
  webapp: { executeAs: 'USER_DEPLOYING', access: 'ANYONE_ANONYMOUS' }
};

fs.writeFileSync(path.join(out, 'Code.gs'), code);
fs.writeFileSync(path.join(out, 'Crypto.gs'), crypto);
fs.writeFileSync(path.join(out, 'Themes.gs'), themes);
fs.writeFileSync(path.join(out, 'Index.html'), page);
fs.writeFileSync(path.join(out, 'appsscript.json'), JSON.stringify(manifest, null, 2) + '\n');

// ---- preview: the server runs inside one function so its names never mix with the page's
const mock = fs.readFileSync(path.join(root, 'test', 'google-mock.js'), 'utf8');
const server = [
  'var SERVER = (function () {',
  mock,
  'var G = makeGoogle({ owner: "owner@preview.example", tz: "Asia/Kolkata" });',
  'var SpreadsheetApp = G.SpreadsheetApp, PropertiesService = G.PropertiesService, CacheService = G.CacheService, LockService = G.LockService, Utilities = G.Utilities, Session = G.Session, MailApp = G.MailApp, DriveApp = G.DriveApp, ScriptApp = G.ScriptApp, HtmlService = G.HtmlService;',
  crypto, themes, code,
  'return { G: G, api: api, setup: setup, seedSample_: seedSample_, validThemes_: validThemes_, publicConfig_: publicConfig_, sendReminders_: sendReminders_, nightly: nightly };',
  '})();'
].join('\n');
let preview = fill(page, '/*__THEMES__*/[]', 'SERVER.validThemes_()'); // fill the page's own placeholders before the server code goes in
preview = fill(preview, '/*__CONFIG__*/{}', 'Object.assign(SERVER.publicConfig_(), { preview: true })');
preview = preview.replace('<script>var THEMES', () => '<script>' + inline(server) + '\n' + inline(src('preview.js')) + '</script>\n<script>var THEMES');
fs.writeFileSync(path.join(prev, 'index.html'), preview);
console.log('Built apps-script/ (Code.gs, Crypto.gs, Themes.gs, Index.html, appsscript.json) and preview/index.html');
