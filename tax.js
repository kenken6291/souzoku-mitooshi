/**
 * 相続みとおし帳 — 相続税の概算と期限の計算
 * 画面から独立した計算だけのファイル。税制が変わったらここの表を直す。
 * 根拠: 国税庁タックスアンサー No.4152 / 4155 / 4158 / 4161 / 4205（2026年12月に確認）
 */
(function (root) {
  var MAN = 10000;
  var RULES = {
    checked: '2026年12月',
    baseFixed: 3000 * MAN,          // 基礎控除 3,000万円
    basePerHeir: 600 * MAN,         //        ＋ 600万円 × 法定相続人
    exemptPerHeir: 500 * MAN,       // 死亡保険金・死亡退職金の非課税枠
    spouseFloor: 16000 * MAN,       // 配偶者の税額軽減 1億6,000万円
    residenceArea: 330,             // 小規模宅地等（自宅の土地）330㎡まで
    residenceCut: 0.8,              //                          80%減
    brackets: [                     // 上限, 税率, 控除額
      [1000 * MAN, 0.10, 0], [3000 * MAN, 0.15, 50 * MAN], [5000 * MAN, 0.20, 200 * MAN],
      [10000 * MAN, 0.30, 700 * MAN], [20000 * MAN, 0.40, 1700 * MAN], [30000 * MAN, 0.45, 2700 * MAN],
      [60000 * MAN, 0.50, 4200 * MAN], [Infinity, 0.55, 7200 * MAN]
    ]
  };

  function floorTo(n, unit) { return Math.floor((n + 1e-6) / unit) * unit; }

  function bracketTax(x) {
    for (var i = 0; i < RULES.brackets.length; i++) {
      var b = RULES.brackets[i];
      if (x <= b[0]) return Math.max(0, Math.round(x * b[1]) - b[2]);
    }
  }

  /** 法定相続人の数と法定相続分。相続放棄した人も数に入れたままにする。 */
  function heirs(c) {
    var spouse = c.spouse ? 1 : 0;
    var kids = (c.children || 0) + Math.min(c.adopted || 0, c.children > 0 ? 1 : 2);  // 養子は実子がいれば1人、いなければ2人まで
    var kind = '', n = 0;
    if (kids) { kind = 'children'; n = kids; }
    else if (c.parents) { kind = 'parents'; n = c.parents; }
    else if (c.siblings) { kind = 'siblings'; n = c.siblings; }
    var sp = !spouse ? 0 : !n ? 1 : kind === 'children' ? 1 / 2 : kind === 'parents' ? 2 / 3 : 3 / 4;
    return { spouse: spouse, kind: kind, others: n, count: spouse + n, spouseShare: sp, eachShare: n ? (1 - sp) / n : 0 };
  }

  function totalTax(taxable, h) {
    if (taxable <= 0 || !h.count) return 0;
    var t = 0;
    if (h.spouse) t += bracketTax(floorTo(taxable * h.spouseShare, 1000));
    if (h.others) t += bracketTax(floorTo(taxable * h.eachShare, 1000)) * h.others;
    return floorTo(t, 100);
  }

  /* ---- 日付 ---- */
  function parse(s) { var m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s || ''); return m ? new Date(Date.UTC(+m[1], m[2] - 1, +m[3])) : null; }
  function fmt(d) { return d.toISOString().slice(0, 10); }
  function addDays(d, n) { return new Date(d.getTime() + n * 864e5); }
  /** nか月後の同じ日。その日がない月は月末。 */
  function addMonths(d, n) {
    var y = d.getUTCFullYear(), m = d.getUTCMonth() + n;
    var last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), last)));
  }

  function baseHoliday(d) {
    var y = d.getUTCFullYear(), m = d.getUTCMonth() + 1, x = d.getUTCDate();
    var monday = d.getUTCDay() === 1 ? Math.ceil(x / 7) : 0;
    var spring = Math.floor(20.8431 + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4));
    var autumn = Math.floor(23.2488 + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4));
    return (m === 1 && (x === 1 || monday === 2)) || (m === 2 && (x === 11 || x === 23)) || (m === 3 && x === spring) ||
      (m === 4 && x === 29) || (m === 5 && x >= 3 && x <= 5) || (m === 7 && monday === 3) || (m === 8 && x === 11) ||
      (m === 9 && (monday === 3 || x === autumn)) || (m === 10 && monday === 2) || (m === 11 && (x === 3 || x === 23));
  }
  function isHoliday(d) {
    if (baseHoliday(d)) return true;
    // 振替休日：日曜の祝日から祝日が続いた、その次の日
    for (var p = addDays(d, -1); baseHoliday(p); p = addDays(p, -1)) if (p.getUTCDay() === 0) return true;
    // 祝日にはさまれた日
    return d.getUTCDay() !== 0 && baseHoliday(addDays(d, -1)) && baseHoliday(addDays(d, 1));
  }
  /** 土日・祝日・年末年始（12/29〜1/3）なら、次の開庁日へ延ばす */
  function nextOpenDay(d) {
    for (;;) {
      var w = d.getUTCDay(), md = fmt(d).slice(5);
      if (w !== 0 && w !== 6 && !isHoliday(d) && !/^(12-29|12-30|12-31|01-02|01-03)$/.test(md)) return d;
      d = addDays(d, 1);
    }
  }

  /** 亡くなったことを知った日からの期限 */
  function deadlines(c) {
    var d = parse(c.knownDate || c.deathDate);
    if (!d) return [];
    // 相続登記は3年以内。2024年4月より前の相続は、2027年3月31日までの経過措置がある
    var reg = addMonths(d, 36), floor = parse('2027-03-31');
    return [
      { id: 'renounce', name: '相続放棄・限定承認', span: '3か月', where: '家庭裁判所', date: fmt(nextOpenDay(addMonths(d, 3))) },
      { id: 'income', name: '準確定申告', span: '4か月', where: '税務署', date: fmt(nextOpenDay(addMonths(d, 4))) },
      { id: 'tax', name: '相続税の申告と納税', span: '10か月', where: '税務署', date: fmt(nextOpenDay(addMonths(d, 10))) },
      { id: 'registry', name: '相続登記', span: '3年', where: '法務局', date: fmt(reg < floor ? floor : reg) }
    ];
  }

  /* ---- 生前贈与の加算 ---- */
  function giftPeriodStart(death) {
    if (fmt(death) <= '2026-12-31') return addMonths(death, -36);
    if (fmt(death) <= '2030-12-31') return parse('2024-01-01');
    return addMonths(death, -84);
  }
  function giftAddBack(gifts, death) {
    var from = giftPeriodStart(death), three = addMonths(death, -36), recent = 0, older = 0;
    gifts.forEach(function (g) {
      var d = parse(g.date);
      if (!d) { recent += g.amount || 0; return; }     // 日付がないものは安全側に全額足す
      if (d > death || d < from) return;
      if (d >= three) recent += g.amount || 0; else older += g.amount || 0;
    });
    return { from: fmt(from), total: recent + Math.max(0, older - 100 * MAN) };
  }

  /* ---- 概算の本体 ---- */
  function estimate(c, items, today) {
    var h = heirs(c), sum = {};
    items.forEach(function (i) { sum[i.kind] = (sum[i.kind] || 0) + (i.amount || 0); });
    var g = function (k) { return sum[k] || 0; };

    var exempt = RULES.exemptPerHeir * h.count;
    var insurance = Math.max(0, g('insurance') - exempt), retirement = Math.max(0, g('retirement') - exempt);
    var left = RULES.residenceArea, cut = 0;
    items.forEach(function (i) {
      if (i.kind !== 'land' || !i.residence || !i.amount || !(i.area > 0)) return;
      var a = Math.min(left, i.area);
      left -= a;
      cut += Math.floor(i.amount * a / i.area * RULES.residenceCut);
    });
    var plus = g('land') + g('building') + g('rental') + g('cash') + g('securities') + g('other');
    var minus = g('debt') + g('funeral');
    var death = parse(c.deathDate) || parse(today);
    var gift = giftAddBack(items.filter(function (i) { return i.kind === 'gift'; }), death);
    var before = floorTo(Math.max(0, plus + insurance + retirement - minus) + gift.total, 1000);
    var after = floorTo(Math.max(0, plus - cut + insurance + retirement - minus) + gift.total, 1000);
    var base = RULES.baseFixed + RULES.basePerHeir * h.count;

    function pay(net) {
      var total = totalTax(net - base, h);
      var rate = !h.spouse ? 0 : !h.others ? 1 : (c.spouseRate === null || c.spouseRate === undefined ? h.spouseShare : c.spouseRate / 100);
      var spouseTax = total * rate;
      var limit = Math.max(RULES.spouseFloor, net * h.spouseShare);
      var credit = net > 0 ? Math.min(spouseTax, total * Math.min(net * rate, limit) / net) : 0;
      var others = total * (1 - rate) * (h.kind === 'siblings' ? 1.2 : 1);   // 兄弟姉妹は2割加算
      return { total: total, spouseRate: rate, spouseTax: spouseTax, credit: Math.round(credit),
               surcharge: Math.round(others - total * (1 - rate)), due: floorTo(Math.max(0, spouseTax - credit + others), 100) };
    }
    return {
      heirs: h, plus: plus, insurance: insurance, retirement: retirement,
      exemptUsed: g('insurance') + g('retirement') - insurance - retirement,
      minus: minus, gift: gift, cut: cut, net: after, netBefore: before, base: base,
      taxable: Math.max(0, after - base), result: pay(after), noCut: pay(before),
      mustFile: h.count > 0 && before > base     // 特例で0円になる場合も、申告は必要
    };
  }

  /** 2027年1月以後の相続で評価方法が変わる、取得5年以内の賃貸不動産 */
  function recentRental(item, today) {
    var d = item.kind === 'rental' && parse(item.date);
    return !!d && addMonths(d, 60) > parse(today);
  }

  /** 起点の日から一定の日数・月数の後。roll=true なら、休みの日は次の開庁日へ延ばす */
  function after(s, due, roll) {
    var d = parse(s);
    if (!d) return '';
    d = due.months ? addMonths(d, due.months) : addDays(d, due.days);
    return fmt(roll ? nextOpenDay(d) : d);
  }

  var api = { RULES: RULES, after: after, heirs: heirs, totalTax: totalTax, estimate: estimate, deadlines: deadlines, giftAddBack: giftAddBack,
              isHoliday: function (s) { return isHoliday(parse(s)); }, parse: parse, recentRental: recentRental,
              daysBetween: function (a, b) { return Math.round((parse(b) - parse(a)) / 864e5); } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Tax = api;
})(this);
