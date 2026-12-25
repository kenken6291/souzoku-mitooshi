/** 相続みとおし帳 — ログイン画面とメイン画面の共通部品 */
(function () {
  var C = window.APP_CONFIG;
  var KEY = 'souzoku-mitooshi.token';

  /* 保存できないブラウザ設定でも動くようにする */
  function store(kind) {
    var mem = {};
    return {
      get: function (k) { try { return window[kind].getItem(k); } catch (e) { return mem[k] || null; } },
      set: function (k, v) { try { window[kind].setItem(k, v); } catch (e) { mem[k] = v; } },
      del: function (k) { try { window[kind].removeItem(k); } catch (e) { } delete mem[k]; }
    };
  }
  var local = store('localStorage'), session = store('sessionStorage');

  var auth = {
    get: function () { return session.get(KEY) || local.get(KEY); },
    /** keep=true のときだけ、タブを閉じてもログインを残す */
    set: function (t, keep) {
      if (keep === undefined) keep = !!local.get(KEY);
      auth.clear();
      (keep ? local : session).set(KEY, t);
    },
    clear: function () { session.del(KEY); local.del(KEY); }
  };

  function ApiError(code, message) { this.code = code; this.message = message; }

  /** GASを呼ぶ。text/plain で送るのは、GASが対応していないCORSの事前確認を起こさないため。 */
  async function api(action, params) {
    if (!C.GAS_WEB_APP_URL) throw new ApiError('NO_URL', '接続先がまだ設定されていません。config.js の GAS_URLS にGASのURLを貼ってください。');
    var res, body;
    try {
      res = await fetch(C.GAS_WEB_APP_URL, {
        method: 'POST', redirect: 'follow',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: action, token: auth.get(), params: params || {} })
      });
    } catch (e) { throw new ApiError('NETWORK', 'サーバーにつながりませんでした。電波の状態を確かめて、もう一度お試しください。'); }
    try { body = await res.json(); }
    catch (e) { throw new ApiError('NOT_JSON', 'サーバーから正しい返事がありません。GASの公開設定が「全員」になっているか確かめてください。'); }
    if (!body.ok) throw new ApiError(body.code, body.message);
    return body.data;
  }

  function esc(v) {
    return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  var timer;
  function toast(msg, bad) {
    var t = $('#toast');
    t.textContent = msg;
    t.className = 'toast show' + (bad ? ' bad' : '');
    clearTimeout(timer);
    timer = setTimeout(function () { t.className = 'toast'; }, bad ? 7000 : 4000);
  }

  /** 処理中はボタンを押せなくする。失敗は box（なければ画面下の通知）に出す。 */
  async function busy(btn, label, fn, box) {
    var old = btn && btn.innerHTML;
    if (btn) { btn.disabled = true; btn.textContent = label; }
    if (box) box.textContent = '';
    try { return await fn(); }
    catch (e) {
      if (e.code === 'AUTH' && window.onAuthLost) return window.onAuthLost(e);
      if (!e.code) console.error(e);
      var m = e.code ? e.message : '思わぬ問題が起きました。画面を読み込み直してください。';
      if (box) { box.textContent = m; box.scrollIntoView({ block: 'nearest' }); } else toast(m, true);
    } finally { if (btn) { btn.disabled = false; btn.innerHTML = old; } }
  }

  var EYE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path class="slash" d="M4 4l16 16"/></svg>';
  /** すべてのパスワード欄に、表示・非表示の目のボタンを付ける */
  function eyes(root) {
    $$('input[type=password]:not([data-eye])', root).forEach(function (i) {
      i.dataset.eye = '1';
      var w = document.createElement('span'); w.className = 'pw';
      i.parentNode.insertBefore(w, i); w.appendChild(i);
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'eye'; b.innerHTML = EYE;
      b.setAttribute('aria-label', 'パスワードを表示'); b.setAttribute('aria-pressed', 'false');
      b.onclick = function () {
        var show = i.type === 'password';
        i.type = show ? 'text' : 'password';
        b.setAttribute('aria-pressed', String(show));
        b.setAttribute('aria-label', show ? 'パスワードを隠す' : 'パスワードを表示');
      };
      w.appendChild(b);
    });
  }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); }
    catch (e) {
      var t = document.createElement('textarea'); t.value = text;
      (document.querySelector('dialog[open]') || document.body).appendChild(t);
      t.select(); document.execCommand('copy'); t.remove();
    }
    toast('コピーしました');
  }

  function openDialog(id) { var d = document.getElementById(id); if (!d.open) d.showModal(); return d; }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-close]');
    if (b) b.closest('dialog').close();
    var o = e.target.closest('[data-open]');
    if (o) { e.preventDefault(); openDialog(o.dataset.open); }
  });

  window.App = { C: C, api: api, auth: auth, local: local, session: session, esc: esc, $: $, $$: $$, toast: toast, busy: busy, eyes: eyes, copy: copy, openDialog: openDialog };
})();
