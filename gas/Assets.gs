/**
 * 相続みとおし帳 — Assets.gs
 * 資産・予定・メモの保存、公開範囲（既定は非公開）、複数人への共有、Driveとの連携
 */

var ITEM_TYPES_ = ['asset', 'event', 'memo'];
var ASSET_KINDS_ = ['land', 'building', 'rental', 'cash', 'securities', 'insurance', 'retirement',
                    'other', 'gift', 'debt', 'funeral'];
var EVENT_KINDS_ = ['tax', 'property_tax', 'registry', 'meeting', 'memorial', 'realestate', 'other'];
var LEVELS_ = ['private', 'selected', 'members', 'public'];
var MIME_EXT_ = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf', 'audio/wav': 'wav' };
var MAX_FILE_ = 9 * 1024 * 1024;

function newShare_() {
  return { level: 'private', members: [], token: randomToken_().slice(0, 40), amount: false, files: false, place: false };
}

/* ------------------------------------------------------------------ */
/* 一覧                                                                */
/* ------------------------------------------------------------------ */

function listItems_(p, ctx) {
  var names = {};
  readAll_('Users').forEach(function (r) { names[r.id] = r.obj.nick; });
  var mine = [], shared = [];
  readAll_('Items').forEach(function (r) {
    if (r.owner === ctx.user.id) mine.push(r.obj);
    else if (canView_(r.obj, ctx.user)) shared.push(viewFor_(r.obj, names[r.owner]));
  });
  return { mine: mine, shared: shared };
}

/** 見てよい人かどうかの判定はここ1か所だけ。 */
function canView_(item, user) {
  if (user && item.owner === user.id) return true;
  var s = item.share;
  if (s.level === 'public') return true;
  if (s.level === 'members') return !!user;
  if (s.level === 'selected') return !!user && s.members.indexOf(user.id) !== -1;
  return false;
}

/** 作成者以外に渡す内容。許可していない部分と、共有相手の情報は含めない。 */
function viewFor_(item, ownerNick) {
  var s = item.share;
  var v = {
    id: item.id, type: item.type, kind: item.kind, title: item.title, date: item.date,
    memo: item.memo, done: item.done, ownerNick: ownerNick || '退会した会員', shared: true,
    amount: s.amount ? item.amount : null, amountHidden: !s.amount && item.amount !== null,
    address: s.place ? item.address : '', video: s.place ? item.video : '',
    photo: s.files && item.photo ? { mime: item.photo.mime } : null,
    audio: s.files && item.audio ? { mime: item.audio.mime } : null,
    token: s.token
  };
  return v;
}

/* ------------------------------------------------------------------ */
/* 保存・削除                                                          */
/* ------------------------------------------------------------------ */

function videoUrl_(v) {
  v = str_(v, 500);
  if (!v) return '';
  if (/^https:\/\/[^\s"'<>]+$/.test(v)) return v;
  if (/^media\/[\w.\-\/]+\.(mp4|webm)$/i.test(v) && v.indexOf('..') === -1) return v;   // GitHubに置いた動画
  throw err_('BAD_VIDEO', '映像は https:// で始まるURLか、media/ファイル名.mp4 の形で入れてください。');
}

/** 評価額の試算に使った数字。直すときに呼び出すためのもので、共有相手には渡さない。 */
function valuation_(v) {
  if (!v || typeof v !== 'object' || !isFinite(v.amount)) return null;
  var o = { amount: int_(v.amount, 0, 1e13), how: str_(v.how, 300), at: date_(v.at), input: {} };
  Object.keys(v.input || {}).slice(0, 40).forEach(function (k) {
    if (/^[a-zA-Z]{1,20}$/.test(k)) o.input[k] = str_(v.input[k], 200);
  });
  return o;
}

function saveItem_(p, ctx) {
  var q = p.item || {};
  if (ITEM_TYPES_.indexOf(q.type) === -1) throw err_('BAD_TYPE', '種類を選んでください。');
  var kinds = q.type === 'asset' ? ASSET_KINDS_ : q.type === 'event' ? EVENT_KINDS_ : ['memo'];
  var title = str_(q.title, 80);
  if (!title) throw err_('NO_TITLE', '名前を入れてください。');
  var clean = {
    type: q.type,
    kind: kinds.indexOf(q.kind) === -1 ? kinds[kinds.length - 1] : q.kind,
    title: title,
    amount: q.amount === '' || q.amount === null || q.amount === undefined ? null : int_(q.amount, 0, 1e13),
    date: date_(q.date),
    address: str_(q.address, 200),
    area: q.area ? Math.min(1e7, Math.max(0, Number(q.area) || 0)) : 0,
    residence: q.residence === true,
    video: videoUrl_(q.video),
    memo: str_(q.memo, 5000),
    caseId: str_(q.caseId, 40),
    done: q.done === true,
    val: valuation_(q.val)
  };
  if (q.type === 'asset' && ['asset', 'memo'].indexOf(clean.kind) !== -1) clean.kind = 'other';

  var photo = p.photo && p.photo.data ? saveFile_(p.photo, title, ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']) : null;
  try {
    return withLock_(function () {
      var item, old = null;
      if (q.id) {
        var hit = findRow_('Items', String(q.id));
        if (!hit || hit.owner !== ctx.user.id) throw err_('NOT_FOUND', 'この項目は見つかりません。');
        item = hit.obj;
        old = item.photo;
      } else {
        if (readAll_('Items').filter(function (r) { return r.owner === ctx.user.id; }).length >= 1000) {
          throw err_('LIMIT', '登録できるのは1,000件までです。');
        }
        // 新しい項目は、画面から何が送られてきても必ず非公開で始める
        item = { id: newId_('i'), owner: ctx.user.id, created: Date.now(), photo: null, audio: null, share: newShare_() };
      }
      Object.keys(clean).forEach(function (k) { item[k] = clean[k]; });
      if (photo || p.removePhoto === true) { item.photo = photo; if (old) trash_(old.id); }
      item.updated = Date.now();
      return { item: put_('Items', ctx.user.id, item) };
    });
  } catch (x) {
    if (photo) trash_(photo.id);
    throw x;
  }
}

function deleteItem_(p, ctx) {
  return withLock_(function () {
    var hit = ownItem_(p.id, ctx);
    trashFiles_(hit.obj);
    sheet_('Items').deleteRow(hit.row);
    return {};
  });
}

function ownItem_(id, ctx) {
  var hit = findRow_('Items', String(id));
  if (!hit || hit.owner !== ctx.user.id) throw err_('NOT_FOUND', 'この項目は見つかりません。');
  return hit;
}

/* ------------------------------------------------------------------ */
/* 公開範囲                                                            */
/* ------------------------------------------------------------------ */

function setShare_(p, ctx) {
  if (LEVELS_.indexOf(p.level) === -1) throw err_('BAD_LEVEL', '公開範囲を選んでください。');
  return withLock_(function () {
    var item = ownItem_(p.id, ctx).obj;
    var contacts = findRow_('Users', ctx.user.id).obj.contacts;
    var members = (Array.isArray(p.members) ? p.members : []).map(String).filter(function (id, i, a) {
      return contacts.indexOf(id) !== -1 && a.indexOf(id) === i;
    });
    if (p.level === 'selected' && !members.length) throw err_('NO_MEMBERS', '見せる相手を1人以上選んでください。');
    // 非公開に戻したらリンクを作り直す。前に送ったリンクは、あとで再公開しても使えない。
    if (p.level === 'private' && item.share.level !== 'private') item.share.token = randomToken_().slice(0, 40);
    item.share.level = p.level;
    item.share.members = members;     // 非公開にしても相手の選択は残し、すぐ戻せるようにする
    ['amount', 'files', 'place'].forEach(function (k) {
      if (typeof p[k] === 'boolean') item.share[k] = p[k];
    });
    return { item: put_('Items', ctx.user.id, item) };
  });
}

function itemByToken_(token) {
  token = String(token || '');
  if (!/^[a-f0-9]{40}$/.test(token)) return null;
  var hit = readAll_('Items').filter(function (r) { return r.obj.share.token === token; })[0];
  return hit ? hit.obj : null;
}

/** リンクから開いたとき。見られない理由は「要ログイン」か「見られない」だけを伝える。 */
function getShared_(p, ctx) {
  var item = itemByToken_(p.token);
  if (!item || !canView_(item, ctx.user)) {
    if (!ctx.user) throw err_('LOGIN_REQUIRED', 'この内容を見るには、ログインが必要な場合があります。');
    throw err_('NOT_FOUND', 'この内容は見られません。非公開になったか、共有相手に入っていない可能性があります。');
  }
  var owner = findRow_('Users', item.owner);
  return { item: viewFor_(item, owner && owner.obj.nick) };
}

/* ------------------------------------------------------------------ */
/* Drive                                                               */
/* ------------------------------------------------------------------ */
/* ファイルはDrive上でも非公開のまま置き、見てよい人だけに中身を渡す。 */

function saveFile_(f, title, allowed) {
  var mime = String(f.mime || '');
  if (allowed.indexOf(mime) === -1) throw err_('BAD_FILE', 'この形式のファイルは使えません。');
  var data = String(f.data || '');
  if (data.length * 0.75 > MAX_FILE_) throw err_('BIG_FILE', 'ファイルが大きすぎます。9MB以下にしてください。');
  var bytes;
  try { bytes = Utilities.base64Decode(data); } catch (x) { throw err_('BAD_FILE', 'ファイルを読めませんでした。'); }
  var name = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd_HHmmss') + '_' +
    title.replace(/[\\\/:*?"<>|\s]+/g, '_').slice(0, 30) + '.' + MIME_EXT_[mime];
  var file = DriveApp.getFolderById(idOf_(prop_('DRIVE_FOLDER_ID'))).createFile(Utilities.newBlob(bytes, mime, name));
  return { id: file.getId(), mime: mime, name: name };
}

function trash_(id) {
  try { DriveApp.getFileById(id).setTrashed(true); } catch (x) { console.warn('Driveのファイルを消せませんでした'); }
}

function trashFiles_(item) {
  if (item.photo) trash_(item.photo.id);
  if (item.audio) trash_(item.audio.id);
}

function getFile_(p, ctx) {
  var which = p.which === 'audio' ? 'audio' : 'photo';
  var item = p.token ? itemByToken_(p.token) : (findRow_('Items', String(p.id)) || {}).obj;
  var mine = item && ctx.user && item.owner === ctx.user.id;
  if (!item || !item[which] || !(mine || (canView_(item, ctx.user) && item.share.files))) {
    throw err_('NOT_FOUND', 'このファイルは見られません。');
  }
  var blob = DriveApp.getFileById(item[which].id).getBlob();
  return { mime: item[which].mime, name: item[which].name, data: Utilities.base64Encode(blob.getBytes()) };
}

/** 読み上げ音声をDriveへ。項目を指定しないときは、音声つきのメモを新しく作る（非公開）。 */
function saveAudio_(p, ctx) {
  var title = str_(p.title, 80) || '読み上げ音声';
  var audio = saveFile_({ mime: 'audio/wav', data: p.data }, title, ['audio/wav']);
  try {
    return withLock_(function () {
      var item;
      if (p.itemId) {
        item = ownItem_(p.itemId, ctx).obj;
        if (item.audio) trash_(item.audio.id);
      } else {
        item = {
          id: newId_('i'), owner: ctx.user.id, created: Date.now(), type: 'memo', kind: 'memo', title: title,
          amount: null, date: '', address: '', area: 0, residence: false, video: '', memo: str_(p.text, 5000),
          caseId: '', done: false, photo: null, share: newShare_()
        };
      }
      item.audio = audio;
      item.updated = Date.now();
      return { item: put_('Items', ctx.user.id, item) };
    });
  } catch (x) {
    trash_(audio.id);
    throw x;
  }
}
