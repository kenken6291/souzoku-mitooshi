/**
 * 相続みとおし帳 — Code.gs
 * 入口（doGet / doPost）、操作の振り分け、スクリプトプロパティ、管理者判定、
 * スプレッドシートの読み書き、APIキーの優先順位フォールバック
 *
 * コードを変えたら「デプロイを管理 → 編集 → 新しいバージョン」で更新してください。
 * 保存しただけでは公開中のURLに反映されません。
 */

var SERVER_VERSION = 'v1.1.0';

/* ------------------------------------------------------------------ */
/* 初期設定                                                            */
/* ------------------------------------------------------------------ */

/** 最初に1回だけ、GASエディタから手動で実行する。何度実行しても既存データは消えない。 */
function setup() {
  var sp = PropertiesService.getScriptProperties();
  if (!sp.getProperty('SPREADSHEET_ID')) {
    var ss = SpreadsheetApp.create('相続みとおし帳_データ');
    sp.setProperty('SPREADSHEET_ID', ss.getId());
  }
  if (!sp.getProperty('DRIVE_FOLDER_ID')) {
    sp.setProperty('DRIVE_FOLDER_ID', DriveApp.createFolder('相続みとおし帳_ファイル').getId());
  }
  if (!sp.getProperty('PEPPER')) sp.setProperty('PEPPER', randomToken_());
  if (!sp.getProperty('TEMP_PW_DELIVERY')) sp.setProperty('TEMP_PW_DELIVERY', 'email');
  ['Users', 'Items', 'Logs'].forEach(function (n) { sheet_(n); });
  // 下の2行は、メール送信と外部通信の権限をまとめて承認してもらうためのもの
  MailApp.getRemainingDailyQuota();
  UrlFetchApp.fetch('https://www.google.com/generate_204', { muteHttpExceptions: true });
  console.log('初期設定が終わりました。続けて ADMIN_EMAILS、GEMINI_API_KEY_1〜3、APP_URL をスクリプトプロパティに入れてください。');
}

/**
 * うまく動かないときに、GASエディタから手動で実行する。
 * どこで止まっているかが「実行ログ」に出る。APIキーなどの値そのものは出さない。
 */
function checkSetup() {
  var ng = 0;
  function step(name, fn) {
    try { console.log('OK  ' + name + '： ' + fn()); }
    catch (x) { ng++; console.log('NG  ' + name + '： ' + (x && x.message ? x.message : x)); }
  }
  function need(v, msg) { if (!v) throw new Error(msg); return v; }
  step('SPREADSHEET_ID', function () { need(prop_('SPREADSHEET_ID'), '空です。setup を実行してください'); return '入っています'; });
  step('スプレッドシートを開く', function () { return SpreadsheetApp.openById(idOf_(prop_('SPREADSHEET_ID'))).getName(); });
  step('シートの用意', function () { return ['Users', 'Items', 'Logs'].map(function (n) { return n + ' ' + Math.max(0, sheet_(n).getLastRow() - 1) + '件'; }).join('、'); });
  step('会員シートを読む', function () { return readAll_('Users').length + '人'; });
  step('Driveのフォルダ', function () { return DriveApp.getFolderById(idOf_(prop_('DRIVE_FOLDER_ID'))).getName(); });
  step('PEPPER', function () { need(prop_('PEPPER'), '空です。setup を実行してください'); return '入っています'; });
  step('パスワードの処理', function () { return need(verifyHash_('test1234', makeHash_('test1234')), '一致しません') && '正常'; });
  step('キャッシュとロック', function () {
    CacheService.getScriptCache().put('check', '1', 60);
    return withLock_(function () { return '正常'; });
  });
  step('メール', function () { return '今日あと' + need(MailApp.getRemainingDailyQuota(), '今日の送信上限に達しています') + '通'; });
  step('ADMIN_EMAILS', function () { need(prop_('ADMIN_EMAILS'), '空です'); return '入っています'; });
  step('Gemini APIキー', function () { return need(geminiKeys_().length, '1本も入っていません') + '本'; });
  step('公示地価のAPIキー', function () { return need(prop_('REINFOLIB_API_KEY'), '空です（なくても動きますが、住所からの自動試算は使えません）') && '入っています'; });
  step('APP_URL', function () { return need(prop_('APP_URL'), '空です（なくても動きますが、メールにURLが載りません）'); });
  console.log(ng ? 'NG が ' + ng + ' 件あります。いちばん上の NG から直してください。' : 'すべてOKです。コードを直した直後なら、新しいバージョンでデプロイしてください。');
}

/** URLがまるごと貼られていても、IDの部分だけを取り出す */
function idOf_(v) {
  var m = /\/(?:d|folders)\/([\w-]{10,})/.exec(v);
  return m ? m[1] : v;
}

function prop_(key, fallback) {
  var v = PropertiesService.getScriptProperties().getProperty(key);
  return v === null || v === undefined || v === '' ? (fallback === undefined ? '' : fallback) : String(v).trim();
}

/* ------------------------------------------------------------------ */
/* 入口                                                                */
/* ------------------------------------------------------------------ */

/** 動作確認用。秘密の値は返さない。 */
function doGet() {
  return json_({ ok: true, app: 'souzoku-mitooshi', version: SERVER_VERSION });
}

/**
 * すべての操作はここを通る。
 * ブラウザ側は Content-Type: text/plain で送る（プリフライトが起きず、CORSで止まらない）。
 */
function doPost(e) {
  try {
    var req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var route = ROUTES_()[req.action];
    if (!route) throw err_('BAD_ACTION', 'この操作には対応していません。GASを新しいバージョンで再デプロイしたか確認してください。');
    var p = req.params || {};
    var ctx = { user: null, session: null };
    if (route.auth !== 'none') {
      ctx = authenticate_(req.token, route.auth === 'optional');
      if (ctx.user && ctx.session.mustChange && !route.allowMustChange) {
        throw err_('MUST_CHANGE', '先に新しいパスワードを設定してください。');
      }
    }
    if (route.auth === 'admin' && !isAdmin_(ctx.user)) throw err_('FORBIDDEN', 'この操作はできません。');
    return json_({ ok: true, data: route.fn(p, ctx) });
  } catch (x) {
    if (x && x.appCode) return json_({ ok: false, code: x.appCode, message: x.message });
    console.error(x && x.stack ? x.stack : x);
    if (/permission|authoriz|権限|承認/i.test(String(x && x.message))) {
      return json_({ ok: false, code: 'NOT_AUTHORIZED', message: 'サーバーの権限の承認がまだです。管理者の方は、GASで setup を実行し、出てきた画面で承認してください。' });
    }
    return json_({ ok: false, code: 'SERVER', message: 'サーバーで問題が起きました。少し待ってからもう一度お試しください。' });
  }
}

/** auth: none=誰でも / optional=ログインしていれば本人扱い / user=要ログイン / admin=管理者のみ */
function ROUTES_() {
  return {
    register:       { auth: 'none', fn: register_ },
    login:          { auth: 'none', fn: login_ },
    forgot:         { auth: 'none', fn: forgot_ },
    changePassword: { auth: 'user', fn: changePassword_, allowMustChange: true },
    logout:         { auth: 'optional', fn: logout_, allowMustChange: true },
    me:             { auth: 'user', fn: me_, allowMustChange: true },
    updateProfile:  { auth: 'user', fn: updateProfile_ },
    deleteAccount:  { auth: 'user', fn: deleteAccount_ },
    contactAdd:     { auth: 'user', fn: contactAdd_ },
    contactRemove:  { auth: 'user', fn: contactRemove_ },
    saveCases:      { auth: 'user', fn: saveCases_ },

    listItems:      { auth: 'user', fn: listItems_ },
    saveItem:       { auth: 'user', fn: saveItem_ },
    deleteItem:     { auth: 'user', fn: deleteItem_ },
    setShare:       { auth: 'user', fn: setShare_ },
    getShared:      { auth: 'optional', fn: getShared_ },
    getFile:        { auth: 'optional', fn: getFile_ },
    saveAudio:      { auth: 'user', fn: saveAudio_ },

    extractPhoto:   { auth: 'user', fn: extractPhoto_ },
    extractText:    { auth: 'user', fn: extractText_ },
    landPrice:      { auth: 'user', fn: landPrice_ },
    explain:        { auth: 'user', fn: explain_ },
    narrate:        { auth: 'user', fn: narrate_ },
    tts:            { auth: 'user', fn: tts_ },

    adminUsers:     { auth: 'admin', fn: adminUsers_ },
    adminSetStatus: { auth: 'admin', fn: adminSetStatus_ },
    adminIssueTemp: { auth: 'admin', fn: adminIssueTemp_ },
    adminLogs:      { auth: 'admin', fn: adminLogs_ }
  };
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function err_(code, message) {
  var e = new Error(message);
  e.appCode = code;
  return e;
}

/* ------------------------------------------------------------------ */
/* 管理者判定（ADMIN_EMAILS は外に出さない）                            */
/* ------------------------------------------------------------------ */

/**
 * ADMIN_EMAILS はこの関数の中でしか読まない。レスポンスに載せるのは本人に対する真偽値だけ。
 * メールアドレスの持ち主だと確かめられた会員（verified）だけを管理者として扱う。
 * これがないと、画面表示で仮パスワードを渡す運用のとき、管理者のアドレスを騙って登録できてしまう。
 */
function isAdmin_(user) {
  if (!user || !user.verified) return false;
  var list = prop_('ADMIN_EMAILS').toLowerCase().split(/[\s,;]+/).filter(String);
  return list.indexOf(user.email) !== -1;
}

/* ------------------------------------------------------------------ */
/* スプレッドシート                                                    */
/* ------------------------------------------------------------------ */
/*
 * 各シートの列は id / owner / updatedAt / json の4つ。
 * 中身をJSON（必ず「{」で始まる）で持つので、入力された「=」などが数式として動くことがない。
 */
var SS_CACHE_ = null;

function sheet_(name) {
  if (!SS_CACHE_) {
    var id = prop_('SPREADSHEET_ID');
    if (!id) throw err_('NOT_SETUP', 'サーバーの初期設定がまだです。GASで setup を実行してください。');
    try { SS_CACHE_ = SpreadsheetApp.openById(idOf_(id)); }
    catch (x) {
      console.error(x && x.stack ? x.stack : x);
      throw err_('SHEET_OPEN', 'データの保存先を開けません。管理者の方は、GASで checkSetup を実行して原因を確かめてください。');
    }
  }
  var sh = SS_CACHE_.getSheetByName(name);
  if (!sh) {
    sh = SS_CACHE_.insertSheet(name);
    sh.appendRow(['id', 'owner', 'updatedAt', 'json']);
    sh.setFrozenRows(1);
  }
  return sh;
}

function readAll_(name) {
  var sh = sheet_(name);
  var last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, 4).getValues().map(function (r, i) {
    var o;
    try { o = JSON.parse(r[3]); } catch (x) { return null; }
    return { row: i + 2, id: String(r[0]), owner: String(r[1]), obj: o };
  }).filter(function (r) { return r && r.id; });
}

function findRow_(name, id) {
  var rows = readAll_(name);
  for (var i = 0; i < rows.length; i++) if (rows[i].id === id) return rows[i];
  return null;
}

/** 追加または上書き。必ず withLock_ の中で呼ぶ。 */
function put_(name, owner, obj) {
  var text = JSON.stringify(obj);
  if (text.length > 48000) throw err_('TOO_LONG', '内容が長すぎて保存できません。メモを短くしてください。');
  var values = [obj.id, owner, Date.now(), text];
  var hit = findRow_(name, obj.id);
  if (hit) sheet_(name).getRange(hit.row, 1, 1, 4).setValues([values]);
  else sheet_(name).appendRow(values);
  return obj;
}

function removeRow_(name, id) {
  var hit = findRow_(name, id);
  if (hit) sheet_(name).deleteRow(hit.row);
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw err_('BUSY', '混み合っています。少し待ってからもう一度お試しください。');
  try {
    var out = fn();
    SpreadsheetApp.flush();
    return out;
  } finally {
    lock.releaseLock();
  }
}

/* ------------------------------------------------------------------ */
/* 小道具                                                              */
/* ------------------------------------------------------------------ */

function randomToken_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
}

function newId_(prefix) {
  return prefix + '_' + Utilities.getUuid().replace(/-/g, '').slice(0, 20);
}

function str_(v, max) {
  return String(v === null || v === undefined ? '' : v).replace(/\u0000/g, '').trim().slice(0, max);
}

function int_(v, min, max) {
  var n = Math.round(Number(v));
  if (!isFinite(n)) return null;
  return Math.min(max, Math.max(min, n));
}

function date_(v) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ''));
  if (!m) return '';
  var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? m[0] : '';
}

/** 一定時間内の回数制限。超えたらエラー。 */
function throttle_(key, max, seconds, message) {
  var cache = CacheService.getScriptCache();
  var k = 'th_' + sha_(key);
  var n = Number(cache.get(k) || 0);
  if (n >= max) throw err_('TOO_MANY', message || '回数が多すぎます。しばらく待ってからお試しください。');
  cache.put(k, String(n + 1), seconds);
}

/* ------------------------------------------------------------------ */
/* Gemini APIキー：第1 → 第2 → 第3 の自動切り替え                       */
/* ------------------------------------------------------------------ */

/**
 * キーはスクリプトプロパティだけに置く。config.js など公開される場所には絶対に書かない。
 * 検証用に1本だけで試すときは GEMINI_API_KEY でも動く（1〜3が全部空のときだけ使う）。
 */
function geminiKeys_() {
  var keys = [1, 2, 3].map(function (n) {
    return { slot: n, key: prop_('GEMINI_API_KEY_' + n) };
  }).filter(function (k) { return k.key; });
  if (!keys.length && prop_('GEMINI_API_KEY')) keys.push({ slot: 0, key: prop_('GEMINI_API_KEY') });
  return keys;
}

function maskKey_(key) {
  return '••••' + String(key).slice(-4);
}

/**
 * モデルとキーを順番に試し、最初に成功した応答を返す。
 * 1つのモデルで全キーを試し、だめなら次のモデルへ進む。
 * build(model) はリクエスト本文を返す関数。
 */
function geminiFetch_(models, build, meta) {
  var keys = geminiKeys_();
  if (!keys.length) throw err_('NO_KEY', 'GeminiのAPIキーがまだ設定されていません。管理者に連絡してください。');
  var cache = CacheService.getScriptCache();
  var tried = {};
  var lastStatus = 0;

  for (var m = 0; m < models.length; m++) {
    var model = models[m];
    if (tried[model]) continue;
    tried[model] = true;
    // 直前に回数超過になったキーは1分だけ後回しにする（全部がそうなら普通に試す）
    var ready = keys.filter(function (k) { return !cache.get('cool_' + model + '_' + k.slot); });
    var order = ready.length ? ready : keys;

    for (var i = 0; i < order.length; i++) {
      var k = order[i];
      var body = build(model);
      var res = callOnce_(model, k.key, body);
      if (res.status === 400 && !res.badKey && body.generationConfig &&
          (body.generationConfig.responseSchema || body.generationConfig.thinkingConfig)) {
        // モデル更新で細かい指定が合わなくなった場合に備え、最小の指定で1回だけやり直す
        delete body.generationConfig.responseSchema;
        delete body.generationConfig.thinkingConfig;
        res = callOnce_(model, k.key, body);
      }
      lastStatus = res.status;
      logAi_(meta, model, k, res.status === 200 ? 'OK' : (res.badKey ? 'キー無効' : 'HTTP ' + res.status));
      if (res.status === 200) {
        return { data: res.data, model: model, slot: k.slot, downgraded: model !== models[0] };
      }
      if (res.status === 429) cache.put('cool_' + model + '_' + k.slot, '1', 60);
      if (res.status === 404) break;                 // モデル名の問題。キーを替えても直らない
      if (res.status === 400 && !res.badKey) break;  // 中身の問題。キーを替えても直らない
    }
  }
  if (lastStatus === 429) throw err_('AI_QUOTA', 'AIの利用枠がいっぱいです。1分ほど待つか、明日もう一度お試しください。');
  if (lastStatus === 400) throw err_('AI_BAD', 'AIがこの内容を読み取れませんでした。別の写真や文章でお試しください。');
  throw err_('AI_DOWN', 'AIにつながりませんでした。少し待ってからもう一度お試しください。');
}

function callOnce_(model, key, body) {
  try {
    var r = UrlFetchApp.fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', {
        method: 'post',
        contentType: 'application/json',
        headers: { 'x-goog-api-key': key },   // URLに付けない（記録に残るため）
        payload: JSON.stringify(body),
        muteHttpExceptions: true
      });
    var status = r.getResponseCode();
    var text = r.getContentText();
    if (status === 200) return { status: 200, data: JSON.parse(text) };
    return { status: status, badKey: /API_KEY_INVALID|API key (not valid|expired)/i.test(text) };
  } catch (x) {
    return { status: 0, badKey: false };       // 通信エラー。次のキーへ
  }
}

/** どのキーで応答したかの記録。キーは下4桁だけ残し、入力内容は残さない。 */
function logAi_(meta, model, k, result) {
  try {
    withLock_(function () {
      var sh = sheet_('Logs');
      var o = {
        id: newId_('l'), at: Date.now(), nick: meta.nick || '', purpose: meta.purpose || '',
        model: model, slot: k.slot, key: maskKey_(k.key), result: result
      };
      sh.appendRow([o.id, meta.userId || '', o.at, JSON.stringify(o)]);
      if (sh.getLastRow() > 2200) sh.deleteRows(2, 700);
    });
  } catch (x) { console.warn('ログを書けませんでした'); }
}

/* ------------------------------------------------------------------ */
/* 管理者の操作                                                        */
/* ------------------------------------------------------------------ */

function maskEmail_(email) {
  var p = String(email).split('@');
  return p[0].slice(0, 2) + '•••@' + (p[1] || '');
}

/** 会員一覧。資産の中身は返さない。メールアドレスは一部を伏せる。 */
function adminUsers_() {
  return readAll_('Users').map(function (r) {
    var u = r.obj;
    return {
      id: u.id, nick: u.nick, email: maskEmail_(u.email), status: u.status,
      created: u.created, lastLogin: u.lastLogin || 0, mustChange: !!u.mustChange
    };
  });
}

function adminSetStatus_(p, ctx) {
  if (p.userId === ctx.user.id) throw err_('SELF', '自分自身は停止できません。');
  return withLock_(function () {
    var hit = findRow_('Users', String(p.userId));
    if (!hit) throw err_('NOT_FOUND', '会員が見つかりません。');
    hit.obj.status = p.status === 'suspended' ? 'suspended' : 'active';
    hit.obj.ver++;                              // ログイン中の端末もすぐ無効にする
    put_('Users', hit.obj.id, hit.obj);
    return { status: hit.obj.status };
  });
}

function adminIssueTemp_(p) {
  var show = p.delivery === 'screen';
  var out = withLock_(function () {
    var hit = findRow_('Users', String(p.userId));
    if (!hit) throw err_('NOT_FOUND', '会員が見つかりません。');
    return { temp: issueTemp_(hit.obj, !show), user: hit.obj };
  });
  if (show) return { tempPassword: out.temp };
  mailTemp_(out.user, out.temp, '管理者が仮パスワードを発行しました。');
  return { sent: true };
}

function adminLogs_() {
  var rows = readAll_('Logs').slice(-100).reverse().map(function (r) { return r.obj; });
  return {
    logs: rows,
    keys: [1, 2, 3].map(function (n) {
      var v = prop_('GEMINI_API_KEY_' + n);
      return { slot: n, set: !!v, key: v ? maskKey_(v) : '' };
    }),
    mailLeft: MailApp.getRemainingDailyQuota()
  };
}
