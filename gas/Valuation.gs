/**
 * 相続みとおし帳 — Valuation.gs
 * 住所から近くの公示地価を探す（国土地理院の住所検索 ＋ 国土交通省 不動産情報ライブラリ）
 *
 * スクリプトプロパティ REINFOLIB_API_KEY が必要（無料・要申請）。
 * ブラウザから直接呼ぶことは提供元が禁じているので、必ずここを通す。
 */

function landPrice_(p, ctx) {
  var address = str_(p.address, 200);
  if (!address) throw err_('NO_ADDRESS', '所在地を入れてください。');
  var key = prop_('REINFOLIB_API_KEY');
  if (!key) throw err_('NO_LAND_KEY', '公示地価の自動検索は、まだ設定されていません。路線価か固定資産税評価額を入れると試算できます。');
  throttle_('land_' + ctx.user.id, 40, 3600);

  var cache = CacheService.getScriptCache(), ck = 'lp_' + sha_(address);
  var hit = cache.get(ck);
  if (hit) return JSON.parse(hit);

  var at = geocode_(address);
  var year = Number(Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy'));
  var points = nearPoints_(at, year, key);
  // その年の公示（3月下旬）の前は、前の年の価格を使う
  if (!points.length) { year--; points = nearPoints_(at, year, key); }
  if (!points.length) throw err_('NO_POINTS', '近くに公示地価の地点が見つかりませんでした。路線価か固定資産税評価額を入れてください。');
  var out = { place: at.title, year: year, points: points };
  cache.put(ck, JSON.stringify(out), 21600);
  return out;
}

function geocode_(address) {
  var found = null;
  try {
    var r = UrlFetchApp.fetch('https://msearch.gsi.go.jp/address-search/AddressSearch?q=' + encodeURIComponent(address), { muteHttpExceptions: true });
    var list = r.getResponseCode() === 200 ? JSON.parse(r.getContentText()) : [];
    // 似た名前の別の町が混ざることがあるので、入力と頭からいちばん長く一致するものを選ぶ
    var best = 3;
    (list || []).slice(0, 200).forEach(function (f) {
      var t = String(f.properties.title || ''), n = 0, a = plain_(address), b = plain_(t);
      while (n < a.length && n < b.length && a.charAt(n) === b.charAt(n)) n++;
      if (n > best) { best = n; found = { lon: Number(f.geometry.coordinates[0]), lat: Number(f.geometry.coordinates[1]), title: t }; }
    });
  } catch (x) { console.warn('住所検索に失敗しました'); }
  if (!found) throw err_('NO_PLACE', '所在地の場所が見つかりませんでした。「東京都世田谷区桜1丁目」のように、都道府県から入れてください。');
  return found;
}

/** 数字の全角・漢数字や「丁目・番・号」の書き方の違いをそろえる */
function plain_(s) {
  return String(s).replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
    .replace(/([一二三四五六七八九])丁目/g, function (m, k) { return '一二三四五六七八九'.indexOf(k) + 1 + '丁目'; })
    .replace(/[\s　]/g, '').replace(/丁目|番地|番|号|[-－−ー‐]/g, '-');
}

function nearPoints_(at, year, key) {
  var z = 13, n = Math.pow(2, z), rad = at.lat * Math.PI / 180;
  var fx = (at.lon + 180) / 360 * n, fy = (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * n;
  var x = Math.floor(fx), y = Math.floor(fy), dx = fx - x < 0.5 ? -1 : 1, dy = fy - y < 0.5 ? -1 : 1;
  // その場所を含む区画と、近い側の隣3つ
  var res = UrlFetchApp.fetchAll([[x, y], [x + dx, y], [x, y + dy], [x + dx, y + dy]].map(function (t) {
    return {
      url: 'https://www.reinfolib.mlit.go.jp/ex-api/external/XPT002?response_format=geojson&z=' + z + '&x=' + t[0] + '&y=' + t[1] +
        '&year=' + year + '&useCategoryCode=00,05,07,10',
      headers: { 'Ocp-Apim-Subscription-Key': key }, muteHttpExceptions: true
    };
  }));
  var out = [], seen = {}, ok = false;
  res.forEach(function (r) {
    var code = r.getResponseCode();
    if (code === 401 || code === 403) throw err_('LAND_KEY', '公示地価のAPIキーが使えません。管理者の方は REINFOLIB_API_KEY を確かめてください。');
    if (code === 404) { ok = true; return; }          // その区画に地点がない
    if (code !== 200) return;
    ok = true;
    var g;
    try { g = JSON.parse(r.getContentText()); } catch (x) { return; }
    (g.features || []).forEach(function (f) {
      var q = f.properties || {}, c = (f.geometry || {}).coordinates || [];
      var price = Number(String(q.u_current_years_price_ja || '').split('(')[0].replace(/[^\d]/g, ''));
      var place = String(q.location || '');
      if (!price || c.length < 2 || seen[place]) return;
      seen[place] = true;
      out.push({
        price: price, place: place.slice(0, 80), use: String(q.use_category_name_ja || '').replace(/^\d+,/, ''),
        station: String(q.nearest_station_name_ja || '').slice(0, 30), distance: meters_(at.lat, at.lon, Number(c[1]), Number(c[0]))
      });
    });
  });
  if (!ok) throw err_('LAND_DOWN', '公示地価のサービスにつながりませんでした。少し待ってからお試しください。');
  return out.sort(function (a, b) { return a.distance - b.distance; }).slice(0, 5);
}

function meters_(la1, lo1, la2, lo2) {
  var k = Math.PI / 180, a = Math.pow(Math.sin((la2 - la1) * k / 2), 2) + Math.cos(la1 * k) * Math.cos(la2 * k) * Math.pow(Math.sin((lo2 - lo1) * k / 2), 2);
  return Math.round(12742000 * Math.asin(Math.sqrt(a)));
}
