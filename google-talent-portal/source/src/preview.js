// Preview only: runs the real server code in this page, on the in-memory stand-in, with sample data.
(function () {
  var G = SERVER.G, st = G._state;
  st.props.SCRYPT_P = '1'; // quicker sign-ins in the preview
  SERVER.setup();
  var sample = SERVER.seedSample_();
  st.active = ''; // from here on, calls come from a visitor, like the live web app
  window.PREVIEW_SAMPLE = sample;
  window.google = { script: { get run() {
    var ok = function () {}, bad = function () {};
    var r = {
      withSuccessHandler: function (f) { ok = f; return r; },
      withFailureHandler: function (f) { bad = f; return r; },
      api: function (a, b, t) { setTimeout(function () { try { ok(SERVER.api(a, b, t)); } catch (e) { bad(e); } }, 120); }
    };
    return r;
  } } };
  document.addEventListener('DOMContentLoaded', function () {
    var box = document.createElement('aside');
    box.setAttribute('aria-label', 'Preview sign-ins');
    box.style.cssText = 'position:fixed;right:12px;top:12px;z-index:200;max-width:300px;font:13px/1.4 system-ui;background:#111;color:#fff;border-radius:12px;padding:10px 12px;box-shadow:0 10px 30px rgba(0,0,0,.4)';
    var pick = [['Super admin', 'Sample Super Admin'], ['Admin', 'Asha Verma'], ['Trainer', 'Neha Sharma'], ['Learner, all done', 'Priya Singh'], ['Learner, has work', 'Rohan Das'], ['First sign-in', 'Kavya Iyer']];
    box.innerHTML = '<b>Preview with sample data</b><br>Password for all: <code>' + sample.password + '</code><br>' + pick.map(function (x) {
      var a = sample.accounts.filter(function (y) { return y.name === x[1]; })[0];
      return '<button type="button" data-fill="' + a.email + '" style="margin:4px 4px 0 0;min-height:32px;border-radius:8px;border:0;padding:4px 8px;cursor:pointer">' + x[0] + '</button>';
    }).join('') + '<button type="button" data-hide style="margin-top:4px;min-height:32px;border-radius:8px;border:0;padding:4px 8px;cursor:pointer">Hide</button>';
    box.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b.hasAttribute('data-hide')) { box.remove(); return; }
      var want = { 'Super admin': 'super', 'Admin': 'admin' }[b.textContent] || 'user'; // each kind of account has its own sign-in page
      if (window.CONFIG && CONFIG.page !== want) { CONFIG.page = want; render(); }
      var id = document.getElementById('li-id'), pw = document.getElementById('li-pw');
      if (id && pw) { id.value = b.getAttribute('data-fill'); pw.value = sample.password; }
    });
    document.body.appendChild(box);
    setInterval(function () { box.style.display = document.getElementById('li-id') ? '' : 'none'; }, 300); // only on the sign-in screen
  });
})();
