/**
 * 相続みとおし帳 — 土地と建物の評価額の概算
 * 画面から独立した計算だけのファイル。毎年または3年ごとに変わる数字は、ここの表を直す。
 * 根拠（2026年12月に確認）:
 *   財産評価基本通達 付表1・6・7（普通住宅地区）、国税庁タックスアンサー No.4614 / 4667
 *   東京法務局 新築建物課税標準価格認定基準表・経年減価補正率表（令和6年度基準）
 */
(function (root) {
  var MAN = 10000;
  var T = {
    kojiRate: 0.8,            // 路線価は地価公示などの80%程度
    fixedToKoji: 0.7,         // 宅地の固定資産税評価額は地価公示の70%程度
    houseLease: 0.3,          // 借家権割合
    depth: [[4, .90], [6, .92], [8, .95], [10, .97], [24, 1], [28, .97], [32, .95], [36, .93], [40, .92], [44, .91], [48, .90], [52, .89], [56, .88],
      [60, .87], [64, .86], [68, .85], [72, .84], [80, .83], [88, .82], [100, .81], [Infinity, .80]],
    width: [[4, .90], [6, .94], [8, .97], [Infinity, 1]],
    long: [[2, 1], [3, .98], [4, .96], [5, .94], [6, .92], [Infinity, .90]],
    // 1㎡あたりの単価（東京、築1年の時点）: [居宅, 共同住宅]
    build: { wood: ['木造', 107000, 116000], light: ['軽量鉄骨造', 121000, 121000], steel: ['鉄骨造', 130000, 130000], rc: ['鉄筋コンクリート造', 166000, 166000] },
    ageWood: [.80, .75, .70, .67, .64, .62, .59, .56, .53, .50, .48, .45, .42, .39, .37, .34, .32, .30, .28, .25, .24, .24, .23, .22, .21, .21, .20],
    ageOther: [.9579, .9309, .9038, .8803, .8569, .8335, .8100, .7866, .7632, .7397, .7163, .6929, .6695, .6460, .6225, .5992, .5757, .5523, .5288, .5054,
      .4820, .4585, .4388, .4189, .3992, .3794, .3596, .3398, .3228, .3059, .2916, .2774, .2631, .2488, .2345, .2294, .2243, .2191, .2140, .2089, .2071, .2053, .2036, .2018, .2000]
  };

  function pick(table, v) { for (var i = 0; i < table.length; i++) if (v < table[i][0]) return table[i][1]; }
  function down(n, d) { var k = Math.pow(10, d); return Math.floor(n * k + 1e-7) / k; }
  function up(n, d) { var k = Math.pow(10, d); return Math.ceil(n * k - 1e-7) / k; }

  /** 築年数。1年に満たない端数は1年とする */
  function age(year, month, today) {
    var t = today.split('-'), m = (+t[0] - year) * 12 + (+t[1] - (month || 1));
    return Math.max(1, Math.ceil(m / 12));
  }

  /** 分譲マンションの補正（区分所有補正率） */
  function mansion(m) {
    if (m.floors <= 2) return { rate: 1, note: '総階数が2階以下なので、マンションの補正はありません' };
    var site = up(m.site * m.share, 2), narrow = up(site / m.own, 3);
    var idx = Math.min(1, down(m.floors / 33, 3));
    var q = -0.033 * m.age + down(idx * 0.239, 3) + 0.018 * Math.max(0, m.floor) - up(narrow * 1.195, 3) + 3.220;
    if (q <= 0) return { rate: 0, gap: q, note: '評価乖離率が0以下です' };
    var level = 1 / q;
    return { rate: level < 0.6 ? q * 0.6 : level <= 1 ? 1 : q, gap: q, level: level };
  }

  /** 土地の使い方による割合。c=借地権割合, r=賃貸割合 */
  function useRate(use, c, r) {
    if (use === 'rented') return 1 - c * T.houseLease * r;   // 貸家が建つ土地
    if (use === 'leased') return 1 - c;                      // 人に貸している土地
    if (use === 'lease') return c;                           // 借りている土地の借地権
    return 1;
  }

  /**
   * 土地。わかっている数字ごとに試算し、正確な順（路線価 → 倍率 → 固定資産税評価額からの換算 → 公示地価）に並べて返す。
   * p: area, share, use, lease, rent, line(千円/㎡), depth, width, fixed, ratio, koji(円/㎡), kojiAll, mansion(補正率)
   */
  function land(p) {
    var out = [], tail = useRate(p.use, p.lease, p.rent) * (p.share || 1) * (p.mansion === undefined ? 1 : p.mansion);
    function add(id, name, own, how, lo, hi) {
      out.push({ id: id, name: name, own: own, value: Math.floor(own * tail + 1e-4), how: how, low: lo && Math.floor(lo * tail + 1e-4), high: hi && Math.floor(hi * tail + 1e-4) });
    }
    if (p.line && p.area) {
      var d = p.depth ? pick(T.depth, p.depth) : 1, w = p.width ? pick(T.width, p.width) : 1, l = p.depth && p.width ? pick(T.long, p.depth / p.width) : 1;
      var unit = Math.floor(p.line * 1000 * d * w * l + 1e-6);
      add('line', '路線価から', unit * p.area, '路線価 ' + (p.line * 1000).toLocaleString() + '円' + (d * w * l < 1 ? ' × 形の補正 ' + down(d * w * l, 4) : '') + ' × ' + p.area + '㎡');
    }
    if (p.fixed && p.ratio) add('ratio', '評価倍率から', p.fixed * p.ratio, '固定資産税評価額 × 倍率 ' + p.ratio);
    else if (p.fixed) add('fixed', '固定資産税評価額から', p.fixed / T.fixedToKoji * T.kojiRate, '固定資産税評価額 ÷ 0.7 × 0.8');
    if (p.koji && p.area) {
      var a = p.kojiAll && p.kojiAll.length > 1 ? p.kojiAll : null, f = function (x) { return x * T.kojiRate * p.area; };
      add('koji', '近くの公示地価から', f(p.koji), '公示地価 ' + p.koji.toLocaleString() + '円 × 0.8 × ' + p.area + '㎡', a && f(Math.min.apply(null, a)), a && f(Math.max.apply(null, a)));
    }
    return out;
  }

  /** 建物。固定資産税評価額があればそのまま、なければ構造・面積・築年から推計する。 */
  function building(p) {
    var own, how, id;
    if (p.fixed) { own = p.fixed; id = 'fixed'; how = '固定資産税評価額'; }
    else if (p.structure && p.floorArea && p.age) {
      var b = T.build[p.structure], t = p.structure === 'wood' ? T.ageWood : T.ageOther;
      var unit = b[p.apartment ? 2 : 1], rate = t[Math.min(p.age, t.length) - 1] / t[0];
      own = unit * rate * p.floorArea; id = 'guess';
      how = b[0] + ' ' + unit.toLocaleString() + '円 × 築' + p.age + '年の割合 ' + down(rate, 3) + ' × ' + p.floorArea + '㎡';
    } else return null;
    var tail = (1 - T.houseLease * (p.rent || 0)) * (p.share || 1) * (p.mansion === undefined ? 1 : p.mansion);
    return { id: id, name: id === 'fixed' ? '固定資産税評価額から' : '構造と築年から', own: own, value: Math.floor(own * tail + 1e-4), how: how };
  }

  var api = { T: T, age: age, mansion: mansion, useRate: useRate, land: land, building: building };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Valuation = api;
})(this);
