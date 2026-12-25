/** 相続みとおし帳 — ログイン、会員登録、再発行、初回のパスワード変更 */
(function () {
  var A = App, $ = A.$, $$ = A.$$;
  var views = ['f-login', 'f-register', 'f-forgot', 'f-sent', 'f-temp'];

  $('#version').textContent = A.C.APP_VERSION;
  A.eyes(document);
  if (A.session.get('next') || A.local.get('next')) $('#next-note').hidden = false;

  function show(id) {
    views.forEach(function (v) { document.getElementById(v).hidden = v !== id; });
    var f = $('#' + id + ' input'); if (f) f.focus();
  }
  document.addEventListener('click', function (e) { var b = e.target.closest('[data-go]'); if (b) show(b.dataset.go); });

  function enter() { location.replace('app.html'); }

  function onSubmit(id, label, fn) {
    var f = document.getElementById(id);
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      A.busy($('button.primary', f), label, function () { return fn(f.elements); }, $('.error', f));
    });
  }
  function fail(m) { throw { code: 'INPUT', message: m }; }

  onSubmit('f-login', 'ログインしています', async function (x) {
    if (!x.email.value || !x.password.value) fail('メールアドレスとパスワードを入れてください。');
    var r = await A.api('login', { email: x.email.value, password: x.password.value });
    A.auth.set(r.token, x.keep.checked);
    x.password.value = '';
    if (r.mustChange) needChange(); else enter();
  });

  function needChange() {
    var d = A.openDialog('d-change');
    d.addEventListener('cancel', function (e) { e.preventDefault(); });   // Escキーで飛ばせないようにする
  }
  onSubmit('f-change', '保存しています', async function (x) {
    if (x.p1.value !== x.p2.value) fail('2つのパスワードが同じではありません。');
    var r = await A.api('changePassword', { newPassword: x.p1.value });
    A.auth.set(r.token);
    A.session.set('first', '1');
    enter();
  });

  var reg = $('#f-register').elements, agree = ['terms', 'self', 'parties'];
  function sync() { $('#b-register').disabled = !agree.every(function (n) { return reg[n].checked; }); }
  agree.forEach(function (n) { reg[n].addEventListener('change', sync); });
  onSubmit('f-register', '登録しています', async function (x) {
    if (!x.nick.value.trim() || !x.email.value) fail('お名前とメールアドレスを入れてください。');
    var r = await A.api('register', {
      nick: x.nick.value, email: x.email.value,
      consents: { terms: x.terms.checked, selfResponsibility: x.self.checked, partiesResolve: x.parties.checked }
    });
    $('#f-login').elements.email.value = x.email.value;
    if (r.delivery === 'screen') { $('#temp-pw').textContent = r.tempPassword; show('f-temp'); }
    else sent(x.email.value);
  });
  $('#temp-copy').onclick = function () { A.copy($('#temp-pw').textContent); };

  onSubmit('f-forgot', '送っています', async function (x) {
    if (!x.email.value) fail('メールアドレスを入れてください。');
    await A.api('forgot', { email: x.email.value });
    $('#f-login').elements.email.value = x.email.value;
    sent(x.email.value);
  });
  function sent(mail) {
    $('#sent-text').textContent = mail + ' に案内を送りました。届いた仮パスワードで、24時間以内にログインしてください。数分待っても届かないときは、迷惑メールの箱も確かめてください。';
    show('f-sent');
  }

  // すでにログイン中なら先へ進む
  if (A.auth.get()) A.api('me').then(function (r) { r.mustChange ? needChange() : enter(); }).catch(function () { A.auth.clear(); });
})();
