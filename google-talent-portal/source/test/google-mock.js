// In-memory stand-in for the Google services the app uses. Used by the tests and the preview.
// It stores tabs as arrays, treats text starting with = or + as a formula, throws on wrong range sizes,
// and has no TextEncoder, like Apps Script.
function makeGoogle(opts) {
  opts = opts || {};
  var state = { props: {}, cache: {}, sheets: {}, files: {}, folders: {}, triggers: [], mail: [], active: opts.owner || '', owner: opts.owner || 'owner@example.com', tz: opts.tz || 'Asia/Kolkata', quota: opts.quota === undefined ? 100 : opts.quota, n: 0, log: [], now: null };
  function uid() { state.n++; var s = ''; for (var i = 0; i < 32; i++) s += '0123456789abcdef'[Math.floor(Math.random() * 16)]; return s.slice(0, 8) + '-' + s.slice(8, 12) + '-4' + s.slice(13, 16) + '-a' + s.slice(17, 20) + '-' + s.slice(20, 32); }

  function makeSheet(ss, name) {
    var data = []; // rows of cells; a cell is a string, number or { formula }
    var sh = {
      _data: data, getName: function () { return name; },
      getLastRow: function () { for (var r = data.length; r > 0; r--) if (data[r - 1] && data[r - 1].some(function (c) { return c !== '' && c !== undefined; })) return r; return 0; },
      setFrozenRows: function () { return sh; },
      getRange: function (row, col, nr, nc) {
        nr = nr || 1; nc = nc || 1;
        if (row < 1 || col < 1 || nr < 1 || nc < 1) throw new Error('Range out of bounds: ' + [row, col, nr, nc].join(','));
        var rng = {
          setValues: function (vals) {
            if (!Array.isArray(vals) || vals.length !== nr) throw new Error('The number of rows in the data does not match the range: ' + (vals && vals.length) + ' vs ' + nr);
            vals.forEach(function (r, i) {
              if (r.length !== nc) throw new Error('The number of columns in the data does not match the range: ' + r.length + ' vs ' + nc);
              data[row - 1 + i] = data[row - 1 + i] || [];
              r.forEach(function (v, j) {
                if (typeof v === 'string' && v.charAt(0) === "'") v = v.slice(1); // a leading quote keeps text as text
                else if (typeof v === 'string' && /^[=+]/.test(v)) v = { formula: v };
                data[row - 1 + i][col - 1 + j] = v;
              });
            });
            return rng;
          },
          getValues: function () {
            var out = [];
            for (var i = 0; i < nr; i++) { var r = []; for (var j = 0; j < nc; j++) { var v = (data[row - 1 + i] || [])[col - 1 + j]; r.push(v === undefined ? '' : (v && v.formula) ? '#FORMULA' : v); } out.push(r); }
            return out;
          },
          clearContent: function () { for (var i = 0; i < nr; i++) for (var j = 0; j < nc; j++) if (data[row - 1 + i]) data[row - 1 + i][col - 1 + j] = ''; return rng; },
          setNumberFormat: function () { return rng; }, setFontWeight: function () { return rng; }
        };
        return rng;
      }
    };
    return sh;
  }
  function makeSpreadsheet(name) {
    var id = 'ss_' + uid(), tabs = [];
    var ss = {
      _tabs: tabs, getId: function () { return id; }, getUrl: function () { return 'https://docs.google.com/spreadsheets/d/' + id; }, getName: function () { return name; }, rename: function (n) { name = n; },
      getSheetByName: function (n) { return tabs.filter(function (t) { return t.getName() === n; })[0] || null; },
      insertSheet: function (n) { var t = makeSheet(ss, n); tabs.push(t); return t; },
      deleteSheet: function (t) { tabs.splice(tabs.indexOf(t), 1); },
      getSheets: function () { return tabs.slice(); }
    };
    ss.insertSheet('Sheet1');
    state.sheets[id] = ss; state.files[id] = { id: id, name: name, created: Date.now(), trashed: false };
    return ss;
  }
  function pad(n) { return ('0' + n).slice(-2); }
  function parts(d, tz) {
    var f = new Intl.DateTimeFormat('en-GB', { timeZone: tz === 'Etc/UTC' ? 'UTC' : tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
    var o = {}; f.formatToParts(d).forEach(function (p) { o[p.type] = p.value; }); if (o.hour === '24') o.hour = '00';
    return o;
  }
  var G = {
    _state: state,
    SpreadsheetApp: {
      openById: function (id) { if (!state.sheets[id]) throw new Error('No spreadsheet ' + id); return state.sheets[id]; },
      create: function (name) { return makeSpreadsheet(name); },
      flush: function () {}
    },
    PropertiesService: { getScriptProperties: function () { return {
      getProperty: function (k) { return Object.prototype.hasOwnProperty.call(state.props, k) ? state.props[k] : null; },
      setProperty: function (k, v) { if (String(v).length > 9000) throw new Error('Property too large'); state.props[k] = String(v); },
      deleteProperty: function (k) { delete state.props[k]; }
    }; } },
    CacheService: { getScriptCache: function () { return {
      get: function (k) { var e = state.cache[k]; return e && e.until > Date.now() ? e.v : null; },
      put: function (k, v, sec) { state.cache[k] = { v: String(v), until: Date.now() + (sec || 600) * 1000 }; },
      remove: function (k) { delete state.cache[k]; }
    }; } },
    LockService: { getScriptLock: function () { return { tryLock: function () { if (state.busy) return false; return true; }, releaseLock: function () {} }; } },
    Utilities: {
      getUuid: uid,
      formatDate: function (d, tz, fmt) {
        var p = parts(d, tz);
        return fmt.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day).replace('HH', p.hour).replace('mm', p.minute);
      }
    },
    Session: {
      getActiveUser: function () { return { getEmail: function () { return state.active; } }; },
      getEffectiveUser: function () { return { getEmail: function () { return state.owner; } }; },
      getScriptTimeZone: function () { return state.tz; }
    },
    MailApp: {
      sendEmail: function (m) { if (state.quota <= 0) throw new Error('Quota exceeded'); state.quota--; state.mail.push(m); },
      getRemainingDailyQuota: function () { return state.quota; }
    },
    DriveApp: {
      createFolder: function (name) { var id = 'fo_' + uid(); state.folders[id] = { id: id, name: name, files: [] }; return G.DriveApp.getFolderById(id); },
      getFolderById: function (id) {
        var f = state.folders[id]; if (!f) throw new Error('No folder');
        return { getId: function () { return id; }, getUrl: function () { return 'https://drive.google.com/drive/folders/' + id; },
          getFiles: function () { var list = f.files.filter(function (x) { return !state.files[x].trashed; }), i = 0; return { hasNext: function () { return i < list.length; }, next: function () { var x = state.files[list[i++]]; return { getDateCreated: function () { return new Date(x.created); }, setTrashed: function (t) { x.trashed = t; }, getId: function () { return x.id; } }; } }; } };
      },
      getFileById: function (id) {
        var file = state.files[id]; if (!file) throw new Error('No file');
        return { makeCopy: function (name, folder) {
          var cid = 'cp_' + uid(), src = state.sheets[id];
          state.files[cid] = { id: cid, name: name, created: Date.now() + state.n, trashed: false, copyOf: id, snapshot: src ? JSON.stringify(src._tabs.map(function (t) { return { name: t.getName(), data: t._data }; })) : '' };
          state.folders[folder.getId()].files.push(cid);
          return { getId: function () { return cid; } };
        } };
      }
    },
    ScriptApp: {
      getProjectTriggers: function () { return state.triggers.map(function (t) { return { getHandlerFunction: function () { return t.fn; }, getUniqueId: function () { return t.id; } }; }); },
      newTrigger: function (fn) { var t = { fn: fn, id: 'tr_' + uid() }; var chain = { timeBased: function () { return chain; }, everyDays: function () { return chain; }, atHour: function (h) { t.hour = h; return chain; }, inTimezone: function () { return chain; }, create: function () { state.triggers.push(t); return t; } }; return chain; },
      getService: function () { return { getUrl: function () { return 'https://script.google.com/macros/s/preview/exec'; } }; }
    },
    HtmlService: {
      XFrameOptionsMode: { DEFAULT: 'DEFAULT', ALLOWALL: 'ALLOWALL' },
      createHtmlOutputFromFile: function () { return { getContent: function () { return state.page || '<html>/*__THEMES__*/[] /*__CONFIG__*/{}</html>'; } }; },
      createHtmlOutput: function (html) { var o = { content: html, setTitle: function () { return o; }, addMetaTag: function () { return o; }, setXFrameOptionsMode: function () { return o; }, getContent: function () { return html; } }; return o; }
    }
  };
  return G;
}
if (typeof module !== 'undefined') module.exports = { makeGoogle: makeGoogle };
