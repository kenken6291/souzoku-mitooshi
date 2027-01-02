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
  usageFetch_('https://www.google.com/generate_204', { muteHttpExceptions: true });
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
    var r = usageFetch_(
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

/* =========================================================
 * メールの差出人（スクリプトプロパティ MAIL_FROM で指定）
 *   - 実行アカウントの Gmail に「他のメールアドレス」として登録・確認済みのアドレスだけ使えます
 *   - 未設定・未登録のときは、これまでどおりの差出人で送ります（会員登録は止まりません）
 *   - 貼り付け後、testMailFrom を1回実行して権限を承認してからデプロイしてください
 * ======================================================= */
const SITE_MAIL_FROM_DEFAULT = '';

/** sendEmail と同じ使い方。オブジェクト1つでも、宛先・件名・本文・オプションの順でも渡せる */
function siteMail_(to, subject, body, options) {
  const mail = to && typeof to === 'object' ? Object.assign({}, to) : Object.assign({ to: to, subject: subject, body: body }, options || {});
  const from = siteMailFrom_();
  const opts = Object.assign({}, mail);
  ['to', 'subject', 'body'].forEach(function (k) { delete opts[k]; });
  if (!from) return MailApp['sendEmail'](mail);
  opts.from = from;
  // GmailApp は絵文字が化けるため、件名と本文からは外し、HTML では文字参照にする
  const plain = function (s) { return String(s == null ? '' : s).replace(/[\u{10000}-\u{10FFFF}]\uFE0F?/gu, ''); };
  if (opts.htmlBody) opts.htmlBody = String(opts.htmlBody).replace(/[\u{10000}-\u{10FFFF}]/gu, function (c) { return '&#' + c.codePointAt(0) + ';'; });
  return GmailApp['sendEmail'](mail.to, plain(mail.subject), plain(mail.body), opts);
}

/** MAIL_FROM が差出人として使えればそのアドレス、使えなければ '' */
function siteMailFrom_() {
  const want = String(PropertiesService.getScriptProperties().getProperty('MAIL_FROM') || SITE_MAIL_FROM_DEFAULT).trim().toLowerCase();
  if (!want) return '';
  try {
    const hit = GmailApp.getAliases().filter(function (a) { return String(a).trim().toLowerCase() === want; })[0];
    if (hit) return hit;
    console.warn('MAIL_FROM が Gmail の差出人に登録されていないため、実行アカウントのアドレスで送ります');
  } catch (e) {
    console.warn('MAIL_FROM を確認できないため、実行アカウントのアドレスで送ります: ' + e);
  }
  return '';
}

/** エディタから実行：権限を承認し、MAIL_FROM が使えれば、そのアドレスあてにテストメールを送る */
function testMailFrom() {
  const want = String(PropertiesService.getScriptProperties().getProperty('MAIL_FROM') || SITE_MAIL_FROM_DEFAULT).trim();
  const aliases = GmailApp.getAliases();
  if (!want) { Logger.log('MAIL_FROM は未設定です。実行アカウントのアドレスで送ります。使える差出人：' + (aliases.join('、') || 'なし')); return; }
  const from = siteMailFrom_();
  if (!from) {
    Logger.log('MAIL_FROM は差出人として使えないため、実行アカウントのアドレスで送ります（MAIL_FROM が実行アカウント自身なら、このままで問題ありません）。使える差出人：' + (aliases.join('、') || 'なし'));
    return;
  }
  siteMail_(want, '差出人のテスト', 'このメールの差出人が MAIL_FROM のアドレスなら設定完了です。');
  Logger.log('OK：差出人 ' + from + ' でテストメールを送りました');
}

/* =========================================================
 * Gemini 利用量の記録部品 v2（gemini-usage-logger 用）
 *   - UrlFetchApp.fetch の代わりに usageFetch_ を使うと、Gemini の呼び出しだけを記録します
 *   - Gemini 以外への通信はそのまま通し、記録に失敗してもサイト本体は止まりません
 *   - 貼り付け後、usageLogTest を1回実行して権限を承認してからデプロイしてください
 * ======================================================= */
const USAGE_LOG_SITE = 'souzoku-mitooshi';
const USAGE_LOG_SPREADSHEET_ID = '1JtiMzse6g-OY3_m23Ab794cYyyDx5yPPAgiAedbBH1U';
const USAGE_LOG_SHEET = 'gemini_usage_log';

/** 最後の確認：設定の書き間違いなどで Neon・Carbon が指定されていたら、Gemini を呼ばずに止める */
function geminiModelCheck_(url, options) {
  const m = String(url).match(/^https:\/\/generativelanguage\.googleapis\.com\/[^?]*\/models\/([^:\/?]+)/);
  let name = m ? decodeURIComponent(m[1]) : '';
  if (/^https:\/\/generativelanguage\.googleapis\.com\/[^?]*\/interactions/.test(String(url))) {
    try { name = String(JSON.parse(options.payload).model || ''); } catch (e) { /* 本文なし */ }
  }
  if (/neon|carbon/i.test(name)) throw new Error('使わない設定のモデルです: ' + name);
}

function usageFetch_(url, options) {
  geminiModelCheck_(url, options);
  usageDailyReserve_(url); // このサイトの1日の上限
  const startedAt = new Date();
  let res;
  try {
    res = options === undefined ? UrlFetchApp['fetch'](url) : UrlFetchApp['fetch'](url, options);
  } catch (err) {
    usageLog_(url, options, null, startedAt, err);
    throw err;
  }
  usageLog_(url, options, res, startedAt, null);
  return res;
}

function usageFetchAll_(requests) {
  requests.forEach(function (r) { if (typeof r === 'string') geminiModelCheck_(r); else geminiModelCheck_(r.url, r); });
  requests.forEach(function (r) { usageDailyReserve_(typeof r === 'string' ? r : r.url); });
  const startedAt = new Date();
  const list = UrlFetchApp['fetchAll'](requests);
  list.forEach(function (res, i) {
    const req = requests[i];
    usageLog_(typeof req === 'string' ? req : req.url, req, res, startedAt, null);
  });
  return list;
}

function usageLog_(url, options, res, startedAt, fetchError) {
  try {
    const u0 = String(url);
    if (u0.indexOf('https://generativelanguage.googleapis.com/') !== 0) return;
    const m = u0.match(/\/models\/([^:\/?]+):(generateContent|streamGenerateContent)/);
    const isInteraction = /\/interactions(\?|$)/.test(u0);
    if (!m && !isInteraction) return; // モデル一覧・ファイル送信・トークン数の計算などは対象外
    if (isInteraction && String((options && options.method) || 'get').toLowerCase() !== 'post') return;

    const status = res ? res.getResponseCode() : 0;
    const text = res ? res.getContentText() : '';
    const data = usageLogParse_(text);
    const ok = status >= 200 && status < 300;
    const n = function (v) { return Number(v) || 0; };
    const pick = function (list, name, field) {
      return (list || []).reduce(function (sum, d) {
        return sum + (String(d.modality).toUpperCase() === name ? n(d[field]) : 0);
      }, 0);
    };

    let model = m ? decodeURIComponent(m[1]) : '';
    let served = data.modelVersion || '';
    let v; // [入力, 出力, 合計, 思考, キャッシュ, 音声入力, 画像出力, 検索回数]
    if (isInteraction) {
      const u = data.usage || {};
      try { model = JSON.parse(options.payload).model || ''; } catch (e) { /* noop */ }
      served = data.model || '';
      const out = n(u.total_output_tokens), th = n(u.total_thought_tokens), inp = n(u.total_input_tokens);
      const searches = (u.grounding_tool_count || []).reduce(function (s, g) { return s + n(g.count); }, 0);
      v = [inp, out, n(u.total_tokens) || inp + out + th, th, n(u.total_cached_tokens),
        pick(u.input_tokens_by_modality, 'AUDIO', 'tokens'), pick(u.output_tokens_by_modality, 'IMAGE', 'tokens'), searches];
    } else {
      const u = data.usageMetadata || {};
      const out = n(u.candidatesTokenCount), th = n(u.thoughtsTokenCount), inp = n(u.promptTokenCount);
      const g = ((data.candidates || [])[0] || {}).groundingMetadata || {};
      v = [inp, out, n(u.totalTokenCount) || inp + out + th, th, n(u.cachedContentTokenCount),
        pick(u.promptTokensDetails, 'AUDIO', 'tokenCount'), pick(u.candidatesTokensDetails, 'IMAGE', 'tokenCount'), (g.webSearchQueries || []).length];
    }
    usageDailyAddYen_(served, model, v);

    let message = '';
    if (!ok) message = String((data.error && data.error.message) || (fetchError && fetchError.message) || text).slice(0, 300);
    const headers = (options && options.headers) || {};
    const inUrl = u0.match(/[?&]key=([^&]+)/);
    const key = String(headers['x-goog-api-key'] || headers['X-Goog-Api-Key'] || (inUrl && inUrl[1]) || '');
    if (key) message = message.split(key).join('***'); // APIキーは記録しない
    if (/^[=+\-@]/.test(message)) message = "'" + message;

    const sheet = SpreadsheetApp.openById(USAGE_LOG_SPREADSHEET_ID).getSheetByName(USAGE_LOG_SHEET);
    if (!sheet) throw new Error('記録シートがありません: ' + USAGE_LOG_SHEET);
    sheet.appendRow([
      Utilities.formatDate(startedAt, 'Asia/Tokyo', 'yyyy-MM-dd HH:mm:ss'),
      USAGE_LOG_SITE, USAGE_LOG_SITE, model || '（不明）', status, ok ? 'OK' : 'NG',
      v[0], v[1], v[2], new Date().getTime() - startedAt.getTime(),
      key.length >= 6 ? '...' + key.slice(-4) : '***', message,
      v[3], v[4], v[5], v[6], served, 'reporter2', usageLogCaller_(), v[7],
    ]);
  } catch (err) {
    console.warn('Gemini利用量の記録に失敗: ' + (err && err.message ? err.message : err));
  }
}

/** どの処理から呼ばれたか（例: doPost > explain_ > geminiPost_）。先頭が doPost 以外なら自動実行や手動実行 */
function usageLogCaller_() {
  const names = [];
  String(new Error().stack || '').split('\n').forEach(function (line) {
    const m = line.match(/^\s*at (?:async )?(?:Object\.)?([A-Za-z_$][\w$]*) \(/);
    if (!m || /^(usage(Fetch|FetchAll|Log|LogCaller)_|__GS_|Array|Error|eval)/.test(m[1])) return;
    if (names[0] !== m[1]) names.unshift(m[1]);
  });
  return (names.length > 5 ? [names[0]].concat(names.slice(-4)) : names).join(' > ') || '（不明）';
}

/** 通常の JSON と、ストリーミング（SSE・JSON配列）の両方から利用量を取り出す */
function usageLogParse_(text) {
  try {
    const j = JSON.parse(text);
    if (!Array.isArray(j)) return j || {};
    return j.filter(function (x) { return x && (x.usageMetadata || x.error); }).pop() || {};
  } catch (e) { /* SSE として読む */ }
  let last = {};
  String(text).split('\n').forEach(function (line) {
    if (line.indexOf('data:') !== 0) return;
    try {
      const j = JSON.parse(line.slice(5));
      const x = j.interaction || j;
      if (x.usageMetadata || x.usage) last = x;
    } catch (e) { /* 途中の行は無視 */ }
  });
  return last;
}

/** 権限の承認と接続確認（Gemini は呼びません。シートにも書き込みません） */
function usageLogTest() {
  const sheet = SpreadsheetApp.openById(USAGE_LOG_SPREADSHEET_ID).getSheetByName(USAGE_LOG_SHEET);
  UrlFetchApp.fetch('https://www.google.com/generate_204', { muteHttpExceptions: true }); // 通信の権限も確認
  Logger.log(sheet ? '✅ 接続できました（サイト名: ' + USAGE_LOG_SITE + '）' : '❌ シート ' + USAGE_LOG_SHEET + ' が見つかりません');
}

/* =========================================================
 * 会員登録の許可制（全サイト共通の許可リスト）
 *   使用料の記録スプレッドシートの「site_members」シートで、状態が「許可」（または空欄）の
 *   メールアドレスだけが会員登録できます。許可のない人は「申請中」として自動で記録されます。
 * ======================================================= */
const ACCESS_MEMBERS_SHEET = 'site_members';
const ACCESS_LIMITS_SHEET = 'site_limits';
const ACCESS_MEMBERS_HEADERS = ['メールアドレス', '状態', '使えるサイト（空欄＝全部）', '名前', '申請したサイト', '申請日時', 'メモ'];
const ACCESS_LIMITS_HEADERS = ['サイト名（*＝ほかの全サイト）', '1日の回数', '1日の金額（円）', 'メモ'];
const ACCESS_MAX_PENDING = 300; // 「申請中」をためておく最大件数（いたずら対策）

function accessMessage_() {
  return '【許可待ち】申し込みを受け付けました。このサイトは許可制です。管理者が許可すると、ログインの案内がメールで届きます。それまでお待ちください（もう一度登録する必要はありません）。';
}

/** このメールアドレスが、このサイトに登録してよいか。だめなときは「申請中」で記録する */
function accessAllowed_(email, name) {
  const mail = String(email == null ? '' : email).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) return true; // 形式の誤りは、サイト本体の確認にまかせる
  const sheet = accessSheets_().getSheetByName(ACCESS_MEMBERS_SHEET);
  const rows = sheet.getDataRange().getValues().slice(1);
  let row = -1;
  let ok = false;
  let ng = false;
  let pending = 0;
  rows.forEach(function (r, i) {
    const state = String(r[1]).trim();
    if (state === '申請中') pending++;
    if (String(r[0]).replace(/^'/, '').trim().toLowerCase() !== mail) return;
    row = i;
    if (state === '' || state === '許可') {
      const sites = String(r[2]).split(/[,、\s]+/).filter(String);
      if (!sites.length || sites.indexOf(USAGE_LOG_SITE) >= 0) ok = true;
    } else if (state !== '申請中') ng = true;
  });
  if (ok && !ng) return true;

  if (row < 0) {
    if (pending < ACCESS_MAX_PENDING) {
      sheet.appendRow([accessCell_(mail.slice(0, 254)), '申請中', '', accessCell_(String(name == null ? '' : name).slice(0, 50)), USAGE_LOG_SITE,
        Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd HH:mm'), '']);
    }
  } else {
    const asked = String(rows[row][4]).split(/[,、\s]+/).filter(String);
    if (asked.indexOf(USAGE_LOG_SITE) < 0) sheet.getRange(row + 2, 5).setValue(asked.concat(USAGE_LOG_SITE).join(', '));
  }
  return false;
}

/** 先頭が = + - @ の文字が、数式として扱われないようにする */
function accessCell_(v) {
  const s = String(v).replace(/[\u0000-\u001F]/g, ' ');
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

/** 共通シートを開く。なければ作る（何度呼んでも安全） */
function accessSheets_() {
  const ss = SpreadsheetApp.openById(USAGE_LOG_SPREADSHEET_ID);
  if (!ss.getSheetByName(ACCESS_MEMBERS_SHEET)) {
    const sh = ss.insertSheet(ACCESS_MEMBERS_SHEET);
    sh.getRange(1, 1, 1, ACCESS_MEMBERS_HEADERS.length).setValues([ACCESS_MEMBERS_HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange(2, 2, sh.getMaxRows() - 1, 1).setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(['許可', '申請中', '拒否'], true).setAllowInvalid(false).build());
  }
  if (!ss.getSheetByName(ACCESS_LIMITS_SHEET)) {
    const rows = [
      ACCESS_LIMITS_HEADERS,
      ['*', 300, 200, 'ほかのすべてのサイト'],
      ['manga-video-pipeline', 500, 500, '長い動画を作るため多め'],
      ['shosetsu-kobo', 500, 500, '長い小説を作るため多め'],
      ['monogatari-kamishibai', 500, 500, '画像と音声を作るため多め'],
      ['todolist', 50, 30, 'ログインなしで使えるため少なめ'],
      ['tabi-shiori', 50, 30, 'ログインなしで使えるため少なめ'],
      ['memo-memo', 50, 30, 'ログインなしで使えるため少なめ'],
      ['rokaru-sozai', 50, 30, 'ログインなしで使えるため少なめ'],
      ['tsume-shogi', 50, 30, 'ログインなしで使えるため少なめ']
    ];
    const sh = ss.insertSheet(ACCESS_LIMITS_SHEET);
    sh.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
    sh.getRange(1, 1, 1, rows[0].length).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return ss;
}

/** 最初の1サイトで1回だけ実行：共通シートを作り、今の設定をログに出す（Geminiは呼びません） */
function accessSetup() {
  const ss = accessSheets_();
  const rows = ss.getSheetByName(ACCESS_MEMBERS_SHEET).getDataRange().getValues().slice(1).filter(function (r) { return r[0]; });
  const ok = rows.filter(function (r) { return ['', '許可'].indexOf(String(r[1]).trim()) >= 0; }).length;
  Logger.log('✅ 許可制の準備ができました（サイト名: ' + USAGE_LOG_SITE + '）');
  Logger.log('許可リスト: ' + ss.getUrl() + ' の「' + ACCESS_MEMBERS_SHEET + '」シート');
  Logger.log('許可 ' + ok + '人 / 全 ' + rows.length + '件');
  usageShowToday();
}

/** このサイトの1日の上限 [回数, 円]。site_limits シートを見る（5分おぼえておく） */
function accessLimits_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('accessLimits');
  if (hit) return JSON.parse(hit);
  let found = null;
  let all = null;
  try {
    const sh = SpreadsheetApp.openById(USAGE_LOG_SPREADSHEET_ID).getSheetByName(ACCESS_LIMITS_SHEET);
    (sh ? sh.getDataRange().getValues().slice(1) : []).forEach(function (r) {
      const site = String(r[0]).trim();
      if (site === USAGE_LOG_SITE) found = r;
      else if (site === '*') all = r;
    });
  } catch (e) {
    console.warn('上限の表を読めませんでした: ' + ((e && e.message) || e));
  }
  const pick = function (i, fallback) {
    const list = [found && found[i], all && all[i]];
    for (let k = 0; k < list.length; k++) {
      const v = list[k];
      if (v !== null && v !== undefined && String(v).trim() !== '' && isFinite(Number(v)) && Number(v) >= 0) return Number(v);
    }
    return fallback;
  };
  const out = [pick(1, USAGE_DEFAULT_DAILY_CALL_LIMIT), pick(2, USAGE_DEFAULT_DAILY_YEN_LIMIT)];
  cache.put('accessLimits', JSON.stringify(out), 300);
  return out;
}

/* =========================================================
 * サイト全体の1日の上限（回数・金額のどちらかに達したら、その日はGeminiを呼ばない）
 *   上限は、使用料の記録スプレッドシートの「site_limits」シートで変えます（反映まで最大5分）。
 *   このサイトだけ別にしたいときは、スクリプトプロパティ DAILY_CALL_LIMIT（回） / DAILY_YEN_LIMIT（円）が優先。0 で完全に止まります。
 *   日本時間の0時に自動で0に戻ります。画面からの操作・自動実行・手動実行のすべてを数えます。
 * ======================================================= */

const USAGE_DEFAULT_DAILY_CALL_LIMIT = 300; // 1日の回数（プロパティ DAILY_CALL_LIMIT で変更）
const USAGE_DEFAULT_DAILY_YEN_LIMIT = 200; // 1日の金額・円（プロパティ DAILY_YEN_LIMIT で変更）
const USAGE_DEFAULT_USD_JPY = 162.5;       // 円換算（プロパティ USD_JPY で変更）

function usageProp_(key) { return PropertiesService.getScriptProperties().getProperty(key); }

function usageDailyLimit_(name, fallback) {
  const v = String(usageProp_(name) == null ? '' : usageProp_(name)).trim();
  const n = Number(v);
  return v === '' || !isFinite(n) || n < 0 ? fallback : n;
}

function usageDailyState_() {
  const today = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
  let s = null;
  try { s = JSON.parse(usageProp_('DAILY_USAGE') || 'null'); } catch (e) { /* 壊れていたら0から */ }
  return s && s.date === today ? s : { date: today, calls: 0, yen: 0 };
}

function usageDailyOver_(s) {
  return s.calls >= usageDailyLimit_('DAILY_CALL_LIMIT', accessLimits_()[0]) ||
    s.yen >= usageDailyLimit_('DAILY_YEN_LIMIT', accessLimits_()[1]);
}

function usageDailyStop_() {
  const e = new Error('本日のAI利用上限（サイト全体）に達しました。明日またお試しください');
  e.userMessage = e.message;
  e.code = 'LIMIT';
  e.dailyLimit = true;
  throw e;
}

/** 上限に達していれば、Geminiを呼ぶ前に止める */
function usageDailyCheck_() {
  if (usageDailyOver_(usageDailyState_())) usageDailyStop_();
}

/** 同時に使われても数えもれが出ないよう、順番に書き込む */
function usageDailyUpdate_(fn) {
  const lock = LockService.getUserLock();
  let locked = false;
  try { locked = lock.tryLock(5000); } catch (e) { /* ロックなしで続ける */ }
  try {
    const s = usageDailyState_();
    if (fn(s) !== false) PropertiesService.getScriptProperties().setProperty('DAILY_USAGE', JSON.stringify(s));
    return s;
  } finally {
    if (locked) lock.releaseLock();
  }
}

/** Geminiを1回呼ぶ直前に数える。上限に達していれば呼ばずに止める */
function usageDailyReserve_(url) {
  if (!/^https:\/\/generativelanguage\.googleapis\.com\/.*(:generateContent|:streamGenerateContent|\/interactions)/.test(String(url))) return;
  let over = false;
  usageDailyUpdate_(function (x) {
    over = usageDailyOver_(x);
    if (!over) x.calls++;
    return !over;
  });
  if (over) usageDailyStop_();
}

/** 応答のトークン数から金額を計算して足す。v = [入力, 出力, 合計, 思考, キャッシュ, 音声入力, 画像出力, 検索回数] */
function usageDailyAddYen_(served, model, v) {
  try {
    if (!v[2]) return;
    const today = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
    const prices = usageDailyPrices_();
    // 単価が分からないモデルは、使いすぎを防ぐため高めの単価で計算する
    const p = usageDailyPrice_(prices, served, today) || usageDailyPrice_(prices, model, today) || [4, 4, 4, 20, 120];
    const tool = Math.max(0, v[2] - v[0] - v[1] - v[3]);
    const cached = Math.min(v[4], v[0]);
    const audio = Math.min(v[5], v[0] - cached);
    const image = Math.min(v[6], v[1]);
    const usd = ((v[0] - cached - audio + tool) * p[0] + audio * p[1] + cached * p[2] +
      (v[1] - image + v[3]) * p[3] + image * p[4]) / 1e6;
    const rate = usageDailyLimit_('USD_JPY', USAGE_DEFAULT_USD_JPY) || USAGE_DEFAULT_USD_JPY;
    usageDailyUpdate_(function (x) {
      x.yen = Math.round((x.yen + usd * rate) * 10000) / 10000;
    });
  } catch (e) {
    console.warn('今日の利用額を計算できませんでした: ' + ((e && e.message) || e));
  }
}

/** 単価表（gemini-usage-logger の gemini_prices シート）。1時間おぼえておく */
function usageDailyPrices_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('usageDailyPrices');
  if (hit) return JSON.parse(hit);
  let list = [];
  try {
    const ss = SpreadsheetApp.openById(USAGE_LOG_SPREADSHEET_ID);
    const tz = ss.getSpreadsheetTimeZone();
    const num = function (x, d) { return x === '' || x === null || isNaN(Number(x)) ? d : Number(x); };
    list = ss.getSheetByName('gemini_prices').getDataRange().getValues().slice(1).filter(function (r) { return r[0]; }).map(function (r) {
      const i = num(r[2], 0);
      const o = num(r[5], 0);
      return [String(r[0]).trim(),
        r[1] instanceof Date ? Utilities.formatDate(r[1], tz, 'yyyy-MM-dd') : String(r[1]).trim().replace(/\//g, '-'),
        i, num(r[3], i), num(r[4], i), o, num(r[6], o)];
    });
  } catch (e) {
    console.warn('単価表を読めませんでした（高めの単価で計算します）: ' + ((e && e.message) || e));
  }
  cache.put('usageDailyPrices', JSON.stringify(list), list.length ? 3600 : 300);
  return list;
}

function usageDailyPrice_(prices, model, date) {
  const name = String(model || '').replace(/^models\//, '');
  const names = [name, name.replace(/-(latest|\d{3}|\d{2}-\d{4}|\d{2}-\d{2})$/, '')];
  for (let i = 0; i < names.length; i++) {
    let best = null;
    prices.forEach(function (p) {
      if (p[0] === names[i] && p[1] <= date && (!best || p[1] > best[1])) best = p;
    });
    if (best) return best.slice(2);
  }
  return null;
}

/** 今日の利用回数・金額と上限をログに出す（Geminiは呼びません） */
function usageShowToday() {
  const s = usageDailyState_();
  Logger.log('今日のGemini: ' + s.calls + '回 / 上限 ' + usageDailyLimit_('DAILY_CALL_LIMIT', accessLimits_()[0]) + '回');
  Logger.log('今日の利用額: 約' + s.yen.toFixed(1) + '円 / 上限 ' + usageDailyLimit_('DAILY_YEN_LIMIT', accessLimits_()[1]) + '円');
  Logger.log(usageDailyOver_(s) ? '⛔ 上限に達しているため、今日はGeminiを止めています' : '✅ 上限内です');
}
