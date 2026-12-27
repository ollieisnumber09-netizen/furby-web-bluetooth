// Password gate: hides every page until the right password is entered once on this device.
(function () {
  var HASH = 'b098cd3865325ae71b726d3afe53a45b17bc16415300042b3bb21cdd98f9d611';
  var KEY = 'furby-gate';
  if (localStorage.getItem(KEY) === HASH) return;
  var hide = document.createElement('style');
  hide.id = 'gate-hide';
  hide.textContent = 'body > *:not(#gate) { display: none !important; }';
  document.documentElement.appendChild(hide);
  async function sha(t) {
    var b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t));
    return Array.from(new Uint8Array(b)).map(function (x) { return x.toString(16).padStart(2, '0'); }).join('');
  }
  function show() {
    var d = document.createElement('div');
    d.id = 'gate';
    d.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#16213a;color:#eef2ff;display:flex;align-items:center;justify-content:center;font:18px system-ui,sans-serif';
    d.innerHTML = '<form style="display:flex;flex-direction:column;gap:12px;width:260px"><b>Private</b><input type="password" placeholder="Password" autofocus style="font:inherit;padding:10px;border-radius:8px;border:0"><button style="font:inherit;padding:10px;border-radius:8px;border:0;background:#7fe3f0">Enter</button><span></span></form>';
    document.body.appendChild(d);
    d.querySelector('form').addEventListener('submit', async function (e) {
      e.preventDefault();
      var h = await sha(d.querySelector('input').value);
      if (h === HASH) { localStorage.setItem(KEY, HASH); location.reload(); }
      else { d.querySelector('span').textContent = 'Wrong password'; }
    });
  }
  if (document.body) show(); else document.addEventListener('DOMContentLoaded', show);
})();
