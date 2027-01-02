/**
 * 相続みとおし帳 — Auth.gs
 * 会員登録、仮パスワード、初回変更、再発行、ログイン、ハッシュ化、共有相手の登録
 */

var SESSION_SEC_ = 21600;                 // 6時間（使っている間は延びる）
var TEMP_PW_MS_ = 24 * 60 * 60 * 1000;    // 仮パスワードの有効期限：24時間
var HASH_ROUNDS_ = 500;
var TERMS_VERSION_ = '2026-12-26';

/* ------------------------------------------------------------------ */
/* ハッシュ                                                            */
/* ------------------------------------------------------------------ */

function hex_(bytes) {
  return bytes.map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}

function sha_(text) {
  return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(text), Utilities.Charset.UTF_8));
}

/** ソルト（会員ごと）＋ペッパー（サーバーだけが持つ値）を加え、SHA-256を繰り返す。 */
function hashPw_(pw, salt, rounds) {
  var h = salt + ':' + pw + ':' + prop_('PEPPER');
  for (var i = 0; i < rounds; i++) h = sha_(h + salt);
  return h;
}

function makeHash_(pw) {
  if (!prop_('PEPPER')) throw err_('NOT_SETUP', 'サーバーの初期設定がまだです。GASで setup を実行してください。');
  var salt = randomToken_().slice(0, 32);
  return ['s1', HASH_ROUNDS_, salt, hashPw_(pw, salt, HASH_ROUNDS_)].join('$');
}

function verifyHash_(pw, stored) {
  var a = String(stored || '').split('$');
  if (a.length !== 4) return false;
  var got = hashPw_(pw, a[2], Number(a[1]));
  var diff = got.length ^ a[3].length;
  for (var i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ a[3].charCodeAt(i);
  return diff === 0;
}

/** 読み間違えやすい文字（0 O 1 l I など）を除いた12文字 */
function tempPassword_() {
  var chars = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  var seed = sha_(randomToken_() + prop_('PEPPER') + Date.now());
  var s = '';
  for (var i = 0; i < 12; i++) s += chars.charAt(parseInt(seed.substr(i * 5, 5), 16) % chars.length);
  return s;
}

function checkPwRule_(pw) {
  pw = String(pw || '');
  if (pw.length < 8 || pw.length > 100 || !/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) {
    throw err_('WEAK_PW', 'パスワードは8文字以上で、英字と数字の両方を入れてください。');
  }
  return pw;
}

/* ------------------------------------------------------------------ */
/* 登録・再発行                                                        */
/* ------------------------------------------------------------------ */

function email_(v) {
  var e = str_(v, 200).toLowerCase();
  if (!/^[a-z0-9][a-z0-9._%+\-]*@[a-z0-9.\-]+\.[a-z]{2,}$/.test(e)) {
    throw err_('BAD_EMAIL', 'メールアドレスの形が正しくありません。');
  }
  return e;
}

function findUserByEmail_(email) {
  var rows = readAll_('Users');
  for (var i = 0; i < rows.length; i++) if (rows[i].obj.email === email) return rows[i].obj;
  return null;
}

/**
 * 仮パスワードを発行して保存する。今のパスワードは消さない。
 * 消してしまうと、他人が再発行を申し込むだけで本人を締め出せるため。
 * 仮パスワードで入ったときに、本パスワードの変更を必須にする。
 */
function issueTemp_(user, byEmail) {
  var temp = tempPassword_();
  user.tempHash = makeHash_(temp);
  user.tempExp = Date.now() + TEMP_PW_MS_;
  user.tempByEmail = !!byEmail;
  user.mustChange = true;
  put_('Users', user.id, user);
  return temp;
}

function mailTemp_(user, temp, lead) {
  var url = prop_('APP_URL');
  try {
    siteMail_({
      to: user.email,
      name: '相続みとおし帳',
      subject: '【相続みとおし帳】仮パスワードのお知らせ',
      body: user.nick + ' さん\n\n' + lead + '\n\n仮パスワード： ' + temp +
        '\n有効期限： 24時間\n' + (url ? '\nログイン： ' + url + '\n' : '') +
        '\nログインすると、新しいパスワードを決める画面が出ます。' +
        '\n心当たりがないときは、このメールを無視してください。今のパスワードはそのまま使えます。\n'
    });
  } catch (x) {
    throw err_('MAIL_FAILED', 'メールを送れませんでした。本日の送信上限に達した可能性があります。管理者に連絡してください。');
  }
}

function memberCode_() {
  var chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  var seed = sha_(randomToken_());
  var s = '';
  for (var i = 0; i < 10; i++) s += chars.charAt(parseInt(seed.substr(i * 5, 5), 16) % chars.length);
  return s.slice(0, 5) + '-' + s.slice(5);
}

function register_(p) {
  var email = email_(p.email);
  var nick = str_(p.nick, 20);
  if (!nick) throw err_('NO_NICK', 'お名前（ニックネーム）を入れてください。');
  if (!accessAllowed_(email, nick)) throw err_('NO_NICK', accessMessage_()); // 許可制
  var c = p.consents || {};
  // 画面側だけでなく、サーバー側でも3つすべての同意を確かめる
  if (c.terms !== true || c.selfResponsibility !== true || c.partiesResolve !== true) {
    throw err_('NO_CONSENT', '3つの項目すべてに同意すると登録できます。');
  }
  throttle_('reg_' + email, 5, 3600);
  throttle_('reg_all', 60, 3600);
  var onScreen = prop_('TEMP_PW_DELIVERY', 'email') === 'screen';

  var out = withLock_(function () {
    var found = findUserByEmail_(email);
    if (found) return { existing: found };
    var u = {
      id: newId_('u'), email: email, nick: nick, code: memberCode_(),
      hash: '', tempHash: '', tempExp: 0, mustChange: true, verified: false,
      status: 'active', fails: 0, lockUntil: 0, ver: 1, contacts: [], cases: [],
      consent: { version: TERMS_VERSION_, at: Date.now(), terms: true, selfResponsibility: true, partiesResolve: true },
      created: Date.now(), lastLogin: 0, ai: {}
    };
    return { user: u, temp: issueTemp_(u, !onScreen) };
  });

  if (out.existing) {
    if (onScreen) throw err_('EXISTS', 'このメールアドレスは登録済みです。ログインするか、仮パスワードを再発行してください。');
    // 登録済みかどうかを画面では明かさず、本人のメールにだけ知らせる
    try {
      siteMail_({
        to: email, name: '相続みとおし帳', subject: '【相続みとおし帳】すでに登録されています',
        body: 'このメールアドレスはすでに会員登録されています。\nパスワードを忘れたときは、ログイン画面の「パスワードを忘れた」から仮パスワードを受け取ってください。\n心当たりがないときは、このメールを無視してください。\n'
      });
    } catch (x) { /* 知らせるだけなので失敗しても続ける */ }
    return { delivery: 'email' };
  }
  if (onScreen) return { delivery: 'screen', tempPassword: out.temp };
  try {
    mailTemp_(out.user, out.temp, '会員登録ありがとうございます。');
  } catch (x) {
    withLock_(function () { removeRow_('Users', out.user.id); });   // 送れなかった登録は残さない
    throw x;
  }
  return { delivery: 'email' };
}

/** 再発行は必ず本人のメールへ送る。画面に出すと、他人のアドレスを入れるだけで乗っ取れてしまう。 */
function forgot_(p) {
  var email = email_(p.email);
  throttle_('forgot_' + email, 3, 3600, '再発行は1時間に3回までです。しばらく待ってからお試しください。');
  throttle_('forgot_all', 60, 3600);
  var out = withLock_(function () {
    var u = findUserByEmail_(email);
    if (!u || u.status !== 'active') return null;
    return { user: u, temp: issueTemp_(u, true) };
  });
  if (out) mailTemp_(out.user, out.temp, '仮パスワードの再発行を受け付けました。');
  return { done: true };
}

/* ------------------------------------------------------------------ */
/* ログイン・セッション                                                */
/* ------------------------------------------------------------------ */

function login_(p) {
  var email = email_(p.email);
  var pw = String(p.password || '');
  throttle_('login_' + email, 30, 3600);
  var bad = 'メールアドレスかパスワードが違います。';

  var r = withLock_(function () {
    var u = findUserByEmail_(email);
    if (!u) { hashPw_(pw, 'x', HASH_ROUNDS_); return { error: ['BAD_LOGIN', bad] }; }
    if (u.lockUntil > Date.now()) {
      return { error: ['LOCKED', '続けて間違えたため、ログインを止めています。15分ほど待ってからお試しください。'] };
    }
    var viaTemp = false;
    var ok = !!u.hash && verifyHash_(pw, u.hash);
    if (!ok && u.tempHash && u.tempExp > Date.now()) { ok = verifyHash_(pw, u.tempHash); viaTemp = ok; }
    if (!ok) {
      u.fails = (u.fails || 0) + 1;
      if (u.fails >= 5) { u.lockUntil = Date.now() + 15 * 60 * 1000; u.fails = 0; }
      put_('Users', u.id, u);
      return { error: ['BAD_LOGIN', bad] };
    }
    if (u.status !== 'active') return { error: ['SUSPENDED', 'この会員は利用を停止されています。管理者に連絡してください。'] };
    u.fails = 0; u.lockUntil = 0; u.lastLogin = Date.now();
    if (viaTemp) {
      if (u.tempByEmail) u.verified = true;      // メールで受け取れた＝アドレスの持ち主
    } else {
      u.tempHash = ''; u.tempExp = 0; u.mustChange = false;   // 思い出せたので仮パスワードは破棄
    }
    put_('Users', u.id, u);
    return { user: u, viaTemp: viaTemp };
  });
  if (r.error) throw err_(r.error[0], r.error[1]);

  return { token: openSession_(r.user, r.viaTemp), mustChange: r.viaTemp, me: publicMe_(r.user) };
}

function openSession_(user, mustChange) {
  var token = randomToken_();
  CacheService.getScriptCache().put('s_' + sha_(token),
    JSON.stringify({ uid: user.id, ver: user.ver, mustChange: !!mustChange }), SESSION_SEC_);
  return token;
}

function authenticate_(token, optional) {
  var cache = CacheService.getScriptCache();
  var key = 's_' + sha_(token || '');
  var raw = token ? cache.get(key) : null;
  if (raw) {
    var s = JSON.parse(raw);
    var hit = findRow_('Users', s.uid);
    if (hit && hit.obj.status === 'active' && hit.obj.ver === s.ver) {
      cache.put(key, raw, SESSION_SEC_);
      return { user: hit.obj, session: { key: key, mustChange: s.mustChange } };
    }
  }
  if (optional) return { user: null, session: null };
  throw err_('AUTH', 'ログインの有効時間が切れました。もう一度ログインしてください。');
}

function logout_(p, ctx) {
  if (ctx.session) CacheService.getScriptCache().remove(ctx.session.key);
  return {};
}

/** 仮パスワードで入った直後は現在のパスワードを聞かない（いま入力したばかりのため）。それ以外は必ず確かめる。 */
function changePassword_(p, ctx) {
  var next = checkPwRule_(p.newPassword);
  throttle_('chpw_' + ctx.user.id, 10, 3600);
  var u = withLock_(function () {
    var u = findRow_('Users', ctx.user.id).obj;
    if (!ctx.session.mustChange && !verifyHash_(String(p.currentPassword || ''), u.hash)) {
      throw err_('BAD_CURRENT', '今のパスワードが違います。');
    }
    if (verifyHash_(next, u.hash) || (u.tempHash && verifyHash_(next, u.tempHash))) {
      throw err_('SAME_PW', '今までと違うパスワードにしてください。');
    }
    u.hash = makeHash_(next);
    u.tempHash = ''; u.tempExp = 0; u.mustChange = false;
    u.ver++;                                     // ほかの端末のログインを切る
    put_('Users', u.id, u);
    return u;
  });
  CacheService.getScriptCache().remove(ctx.session.key);
  return { token: openSession_(u, false), me: publicMe_(u) };
}

/* ------------------------------------------------------------------ */
/* 自分の情報・共有相手                                                */
/* ------------------------------------------------------------------ */

function publicMe_(u) {
  var admin = isAdmin_(u);
  return {
    id: u.id, nick: u.nick, email: u.email, code: u.code, isAdmin: admin,
    canUseLocked: canUseLocked_(admin),
    cases: u.cases || [], contacts: contactList_(u)
  };
}

function me_(p, ctx) {
  return { me: publicMe_(ctx.user), mustChange: ctx.session.mustChange };
}

function contactList_(u) {
  if (!(u.contacts || []).length) return [];
  var byId = {};
  readAll_('Users').forEach(function (r) { byId[r.id] = r.obj; });
  return u.contacts.filter(function (id) { return byId[id]; }).map(function (id) {
    return { id: id, nick: byId[id].nick };
  });
}

function editMe_(ctx, fn) {
  return withLock_(function () {
    var u = findRow_('Users', ctx.user.id).obj;
    fn(u);
    put_('Users', u.id, u);
    return { me: publicMe_(u) };
  });
}

function updateProfile_(p, ctx) {
  var nick = str_(p.nick, 20);
  if (!nick) throw err_('NO_NICK', 'お名前（ニックネーム）を入れてください。');
  return editMe_(ctx, function (u) { u.nick = nick; });
}

/** 会員コードを教えてもらった相手だけを追加できる。会員の一覧や検索は用意しない。 */
function contactAdd_(p, ctx) {
  throttle_('contact_' + ctx.user.id, 20, 3600);
  var code = str_(p.code, 20).toUpperCase().replace(/[^A-Z0-9]/g, '');
  var hit = readAll_('Users').filter(function (r) {
    return r.obj.status === 'active' && r.obj.code.replace('-', '') === code;
  })[0];
  if (!hit) throw err_('NOT_FOUND', 'この会員コードは見つかりません。相手の設定画面に出ている10文字を確かめてください。');
  if (hit.id === ctx.user.id) throw err_('SELF', 'これは自分の会員コードです。相手のコードを入れてください。');
  return editMe_(ctx, function (u) {
    if (u.contacts.indexOf(hit.id) === -1) {
      if (u.contacts.length >= 100) throw err_('LIMIT', '共有相手は100人までです。');
      u.contacts.push(hit.id);
    }
  });
}

/** 相手を外したら、その人に見せていた項目からも外す。 */
function contactRemove_(p, ctx) {
  var id = String(p.id);
  return withLock_(function () {
    var u = findRow_('Users', ctx.user.id).obj;
    u.contacts = u.contacts.filter(function (x) { return x !== id; });
    put_('Users', u.id, u);
    readAll_('Items').forEach(function (r) {
      if (r.owner !== u.id || (r.obj.share.members || []).indexOf(id) === -1) return;
      r.obj.share.members = r.obj.share.members.filter(function (x) { return x !== id; });
      if (r.obj.share.level === 'selected' && !r.obj.share.members.length) r.obj.share.level = 'private';
      put_('Items', u.id, r.obj);
    });
    return { me: publicMe_(u) };
  });
}

/** 保存した分け方の案 */
function plan_(v) {
  if (!v || typeof v !== 'object' || !Array.isArray(v.target)) return null;
  var o = { id: str_(v.id, 20), target: v.target.slice(0, 41).map(function (n) { return Math.min(100, Math.max(0, Number(n) || 0)); }), even: v.even !== false, holder: {} };
  Object.keys(v.holder || {}).slice(0, 200).forEach(function (k) {
    if (/^i_[a-z0-9]{8,30}$/.test(k)) o.holder[k] = v.holder[k] === 'pool' ? 'pool' : int_(v.holder[k], 0, 40) || 0;
  });
  return o;
}

/** 相続ケース（誰の相続か）と、家族構成などの試算条件 */
function saveCases_(p, ctx) {
  var list = (Array.isArray(p.cases) ? p.cases : []).slice(0, 10).map(function (c) {
    return {
      id: /^c_[a-z0-9]{4,30}$/.test(c.id) ? c.id : newId_('c'),
      name: str_(c.name, 30) || '名前のない相続',
      spouse: c.spouse === true,
      children: int_(c.children, 0, 20) || 0,
      adopted: int_(c.adopted, 0, 20) || 0,
      parents: int_(c.parents, 0, 2) || 0,
      siblings: int_(c.siblings, 0, 20) || 0,
      knownDate: date_(c.knownDate),
      deathDate: date_(c.deathDate),
      spouseRate: c.spouseRate === null || c.spouseRate === undefined || c.spouseRate === '' ? null : int_(c.spouseRate, 0, 100),
      done: (Array.isArray(c.done) ? c.done : []).filter(function (x, i, a) {
        return /^[a-z]{2,20}$/.test(x) && a.indexOf(x) === i;
      }).slice(0, 60),
      names: (Array.isArray(c.names) ? c.names : []).slice(0, 41).map(function (n) { return str_(n, 20); }),
      plan: plan_(c.plan)
    };
  });
  return editMe_(ctx, function (u) { u.cases = list; });
}

/** 退会。本人の項目とDriveのファイルを消す。 */
function deleteAccount_(p, ctx) {
  throttle_('bye_' + ctx.user.id, 5, 3600);
  if (!verifyHash_(String(p.password || ''), ctx.user.hash)) throw err_('BAD_CURRENT', 'パスワードが違います。');
  withLock_(function () {
    readAll_('Items').filter(function (r) { return r.owner === ctx.user.id; }).reverse().forEach(function (r) {
      trashFiles_(r.obj);
      sheet_('Items').deleteRow(r.row);
    });
    removeRow_('Users', ctx.user.id);
  });
  CacheService.getScriptCache().remove(ctx.session.key);
  return {};
}
