/**
 * 相続みとおし帳 — 分け方の案づくり
 * 画面から独立した計算だけのファイル（tax.js の後に読み込む）。
 * 考え方：不動産などの分けにくい財産を先に割り当て、現金・預金と株で目標の割合に近づけ、残った差を代償金で示す。
 */
(function (root) {
  var Tax = typeof module !== 'undefined' && module.exports ? require('./tax.js') : root.Tax;
  var MAN = 10000;
  var EASY = { cash: 1, securities: 1 };                                     // 分けやすい財産
  var HARD = { land: 1, building: 1, rental: 1, other: 1 };                  // だれか1人に割り当てる財産
  var NAMED = { insurance: 1, retirement: 1 };                               // 受取人が決まっている（遺産分割の対象外）

  /** 実際に話し合いに加わる相続人。養子は人数の制限なく全員入れる（制限があるのは税の計算だけ）。 */
  function people(c) {
    var kids = (c.children || 0) + (c.adopted || 0), kind = '', n = 0, label = '';
    if (kids) { kind = 'children'; n = kids; label = '子'; }
    else if (c.parents) { kind = 'parents'; n = c.parents; label = '父母'; }
    else if (c.siblings) { kind = 'siblings'; n = c.siblings; label = '兄弟姉妹'; }
    var sp = !c.spouse ? 0 : !n ? 1 : kind === 'children' ? 1 / 2 : kind === 'parents' ? 2 / 3 : 3 / 4, out = [];
    // 遺留分：全体の1/2（父母だけが相続人なら1/3）× 法定相続分。兄弟姉妹にはない
    var res = kind === 'parents' && !c.spouse ? 1 / 3 : 1 / 2;
    if (c.spouse) out.push({ role: 'spouse', label: '配偶者', share: sp, reserve: kind === 'siblings' ? 1 / 2 : sp * res });
    for (var i = 0; i < n; i++) {
      out.push({ role: kind, label: label + (n > 1 ? i + 1 : ''), share: (1 - sp) / n, reserve: kind === 'siblings' ? 0 : (1 - sp) / n * res });
    }
    out.forEach(function (p, i) { p.name = (c.names && c.names[i]) || p.label; });
    return out;
  }

  function sum(a, f) { return a.reduce(function (s, x) { return s + (f ? f(x) : x); }, 0); }

  /** 同じ所在地の土地と建物は、ひとまとまりで同じ人に割り当てる */
  function groups(items) {
    var g = {}, anyHome = items.some(function (i) { return i.kind === 'land' && i.residence; });
    items.filter(function (i) { return HARD[i.kind] && i.amount; }).forEach(function (i) {
      var k = i.kind !== 'other' && i.address ? 'a:' + i.address.replace(/\s/g, '') : 'i:' + i.id;
      g[k] = g[k] || { items: [], value: 0, home: false };
      g[k].items.push(i); g[k].value += i.amount;
      // 自宅の印がある土地と、所在地の書かれていない建物は、住まいとみなす
      if (i.residence || (i.kind === 'building' && (!anyHome || !i.address))) g[k].home = true;
    });
    return Object.keys(g).map(function (k) { return g[k]; }).sort(function (a, b) { return b.home - a.home || b.value - a.value; });
  }

  function assign(ps, items, target, fixed) {
    var total = sum(items, function (i) { return HARD[i.kind] || EASY[i.kind] ? i.amount || 0 : 0; });
    var have = ps.map(function () { return 0; }), holder = {};
    function neediest() {
      var best = 0;
      ps.forEach(function (p, i) { if (target[i] * total - have[i] > target[best] * total - have[best] + 0.5) best = i; });
      return best;
    }
    groups(items).forEach(function (g) {
      var who = g.home && ps[0].role === 'spouse' && target[0] > 0 ? 0 : neediest();
      g.items.forEach(function (i) { var w = fixed[i.id] === undefined ? who : fixed[i.id]; holder[i.id] = w; if (w !== 'pool') have[w] += i.amount; });
    });
    items.forEach(function (i) {
      if (EASY[i.kind]) holder[i.id] = fixed[i.id] === undefined ? 'pool' : fixed[i.id];
      else if (NAMED[i.kind]) holder[i.id] = fixed[i.id] === undefined ? 0 : fixed[i.id];
      else if (i.kind === 'gift') holder[i.id] = fixed[i.id] === undefined ? (ps[0].role === 'spouse' && ps.length > 1 ? 1 : 0) : fixed[i.id];
      if (holder[i.id] !== undefined && holder[i.id] !== 'pool' && !(holder[i.id] < ps.length)) holder[i.id] = 0;
    });
    return holder;
  }

  /** plan: { target:[割合の合計1], holder:{項目ID: 人の番号 | 'pool'}, even: 代償金で差をならすか } */
  function evaluate(c, items, plan, today) {
    var ps = people(c), h = Tax.heirs(c), death = Tax.parse(c.deathDate || today);
    var holder = assign(ps, items, plan.target, plan.holder || {});
    var r = ps.map(function (p, i) { return { person: p, target: plan.target[i], items: [], hard: 0, cash: 0, comp: 0, named: 0, debt: 0, cut: 0, gifts: [] }; });
    var pool = 0, left = Tax.RULES.residenceArea;

    items.forEach(function (i) {
      var w = holder[i.id], v = i.amount || 0;
      if (i.kind === 'debt' || i.kind === 'funeral') { r.forEach(function (x) { x.debt += v * x.person.share; }); return; }
      if (w === 'pool') { pool += v; return; }
      if (w === undefined) return;
      if (i.kind === 'gift') { r[w].gifts.push(i); return; }
      r[w].items.push(i);
      if (NAMED[i.kind]) { r[w].named += v; return; }
      r[w].hard += v;
      if (i.kind === 'land' && i.residence && i.area > 0) {
        var a = Math.min(left, i.area); left -= a;
        r[w].cut += Math.floor(v * a / i.area * Tax.RULES.residenceCut);
      }
    });

    var total = pool + sum(r, function (x) { return x.hard; });
    var need = r.map(function (x) { return Math.max(0, x.target * total - x.hard); }), all = sum(need), used = 0, last = 0;
    r.forEach(function (x, i) { if (need[i] > need[last]) last = i; });
    r.forEach(function (x, i) { x.cash = all ? Math.floor(pool * need[i] / all / MAN) * MAN : 0; used += x.cash; });
    r[last].cash += pool - used;                                   // 1万円未満の端数

    var gap = 0;
    r.forEach(function (x) { x.gap = x.target * total - x.hard - x.cash; if (x.gap > 0) gap += x.gap; });
    if (plan.even !== false && gap >= MAN) r.forEach(function (x) { x.comp = Math.round(x.gap / MAN) * MAN; });
    // 1万円単位に丸めた差は、いちばん多く払う人で合わせる
    var off = sum(r, function (x) { return x.comp; });
    if (off) r.reduce(function (a, b) { return b.comp < a.comp ? b : a; }).comp -= off;

    /* 税 */
    ['insurance', 'retirement'].forEach(function (k) {
      var t = sum(items, function (i) { return i.kind === k ? i.amount || 0 : 0; }), ex = Math.min(t, Tax.RULES.exemptPerHeir * h.count);
      r.forEach(function (x) {
        var v = sum(x.items, function (i) { return i.kind === k ? i.amount || 0 : 0; });
        x.namedTax = (x.namedTax || 0) + (t ? v - ex * v / t : 0);
      });
    });
    r.forEach(function (x) {
      x.gets = x.hard + x.cash + x.comp;                           // 遺産から受け取る分
      x.gift = Tax.giftAddBack(x.gifts, death).total;
      x.taxable = Math.floor((Math.max(0, x.gets - x.cut + x.namedTax - x.debt) + x.gift) / 1000 + 1e-6) * 1000;
    });
    var net = sum(r, function (x) { return x.taxable; }), base = Tax.RULES.baseFixed + Tax.RULES.basePerHeir * h.count;
    var tax = Tax.totalTax(net - base, h);
    r.forEach(function (x) {
      var t = net ? tax * x.taxable / net : 0;
      if (x.person.role === 'spouse') t -= net ? tax * Math.min(x.taxable, Math.max(Tax.RULES.spouseFloor, net * h.spouseShare)) / net : 0;
      if (x.person.role === 'siblings') t *= 1.2;
      x.tax = Math.floor(Math.max(0, t) / 100 + 1e-6) * 100;
      x.after = x.gets + x.named - x.debt - x.tax;                 // 借入などと税を引いて手元に残る分
      x.ready = x.cash + x.comp + x.named - x.debt - x.tax;        // そのうち現金になりやすい分
      x.reserve = Math.max(0, x.person.reserve * (total - sum(r, function (y) { return y.debt; })));
      x.short = x.gets - x.debt < x.reserve - MAN;
    });

    var out = { rows: r, total: total, pool: pool, holder: holder, net: net, tax: sum(r, function (x) { return x.tax; }), second: null };
    if (ps[0] && ps[0].role === 'spouse' && h.kind === 'children') {
      // 配偶者が受け取った分をそのまま残して亡くなった場合。配偶者自身の財産は含まない
      var h2 = Tax.heirs({ spouse: false, children: c.children, adopted: c.adopted });
      out.second = Tax.totalTax(Math.max(0, r[0].after) - Tax.RULES.baseFixed - Tax.RULES.basePerHeir * h2.count, h2);
    }
    return out;
  }

  /** 自動で作る案。意味が同じになるものは出さない。 */
  function plans(c, items, today) {
    var ps = people(c), n = ps.length, out = [];
    if (n < 2) return out;
    var legal = ps.map(function (p) { return p.share; });
    function add(id, name, note, target) {
      var same = out.some(function (o) { return o.plan.target.every(function (t, i) { return Math.abs(t - target[i]) < 0.005; }); });
      if (!same) { var plan = { id: id, target: target, holder: {}, even: true }; out.push({ id: id, name: name, note: note, plan: plan, result: evaluate(c, items, plan, today) }); }
    }
    add('legal', '法定相続分どおり', '民法の目安の割合で分けます。', legal);
    if (ps[0].role === 'spouse') {
      var rest = function (r) { return ps.map(function (p, i) { return i ? (1 - r) / (n - 1) : r; }); };
      var base = out[0].result, most = base.net ? Math.min(1, Math.max(Tax.RULES.spouseFloor, base.net * legal[0]) / base.net) : 1;
      if (most > legal[0]) add('spouse', '配偶者に多く', '配偶者の税額軽減を大きく使い、今回の税を抑えます。', rest(Math.floor(most * 100) / 100));
      var home = sum(groups(items), function (g) { return g.home ? g.value : 0; });
      if (home && base.total && home / base.total < legal[0]) add('home', '配偶者は住まい中心', '配偶者は自宅、ほかの人が残りを受け取ります。', rest(home / base.total));
      add('equal', '全員同じ割合', '人数で等しく分けます。', ps.map(function () { return 1 / n; }));
    }
    return out;
  }

  var api = { people: people, evaluate: evaluate, plans: plans, EASY: EASY, HARD: HARD, NAMED: NAMED };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Division = api;
})(this);
