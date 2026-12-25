/** 相続みとおし帳 — メイン画面 */
(function () {
  var A = App, C = A.C, $ = A.$, $$ = A.$$, esc = A.esc, api = A.api, busy = A.busy, toast = A.toast;
  var S = { me: null, mine: [], shared: [], tab: 'home', scope: 'mine', caseId: '', photo: null, editing: null, wav: null };

  var KINDS = {
    asset: [['cash', '現金・預金'], ['land', '土地'], ['building', '建物'], ['rental', '人に貸している不動産'], ['securities', '株・投資信託'],
      ['insurance', '死亡保険金'], ['retirement', '死亡退職金'], ['other', 'その他の財産'], ['gift', '生前贈与'], ['debt', '借入・未払い'], ['funeral', '葬式費用']],
    event: [['tax', '相続税などの納税'], ['property_tax', '固定資産税'], ['registry', '登記'], ['meeting', '家族会議'], ['memorial', '法事'], ['realestate', '不動産の予定'], ['other', 'その他の予定']],
    memo: [['memo', 'メモ']]
  };
  var HINTS = {
    land: '金額は相続税評価額です。わからなければ「評価額を自動で試算する」で目安を出せます。宅地が対象で、田畑や山林には使えません。',
    building: '金額は固定資産税評価額です。固定資産税の通知書にある「評価額」を入れます。',
    rental: '日付には取得した日を入れてください。2027年1月1日以後の相続では、取得から5年以内の賃貸不動産の評価方法が変わります。',
    insurance: '法定相続人1人につき500万円まで非課税になる分は、自動で引きます。受け取る全額を入れてください。',
    retirement: '法定相続人1人につき500万円まで非課税になる分は、自動で引きます。全額を入れてください。',
    gift: '日付には贈与した日を入れてください。亡くなる前の一定期間の贈与は、相続財産に足されます。',
    funeral: '通夜や葬儀、火葬の費用です。香典返しや墓地の購入費は含めません。',
    tax: '日付には納付の期限を入れてください。近づくと「見通し」に出ます。',
    property_tax: '日付には納付の期限を入れてください。分けて納めるときは、期ごとに登録します。'
  };
  var LEVEL = { private: '非公開', selected: '選んだ会員だけ', members: '登録会員の全員', public: 'だれでも（リンク）' };

  function kindName(i) { var k = (KINDS[i.type] || []).filter(function (x) { return x[0] === i.kind; })[0]; return k ? k[1] : ''; }
  function yen(n) { return n === null || n === undefined ? '' : Math.round(n).toLocaleString('ja-JP') + '円'; }
  /** 1億2,000万円 のような読みやすい形 */
  function man(n) {
    if (!n) return '0円';
    var o = Math.floor(n / 1e8), m = Math.floor(n % 1e8 / 1e4), r = Math.round(n % 1e4);
    return (o ? o.toLocaleString() + '億' : '') + (m ? m.toLocaleString() + '万' : '') + (r ? r.toLocaleString() : '') + '円';
  }
  /** 目安として見せる金額は1万円単位に丸める */
  function about(n) { return Math.abs(n) < 5000 ? '0円' : man(Math.round(n / 1e4) * 1e4); }
  function today() { return new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10); }
  function jdate(s) { var p = String(s || '').split('-'); return p.length === 3 ? +p[0] + '年' + +p[1] + '月' + +p[2] + '日' : ''; }
  function toHalf(s) { return String(s).replace(/[０-９．]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); }); }
  /** 「1億2000万」「3,500,000」「300万円」を数字にする */
  function parseYen(s) {
    s = toHalf(s).replace(/[,，、\s円¥￥]/g, '');
    if (!s) return null;
    if (/^\d+$/.test(s)) return Number(s);
    var m = /^(?:(\d+(?:\.\d+)?)億)?(?:(\d+(?:\.\d+)?)万)?(\d+)?$/.exec(s);
    return m ? Math.round((+m[1] || 0) * 1e8 + (+m[2] || 0) * 1e4 + (+m[3] || 0)) : NaN;
  }
  function find(id) { return S.mine.concat(S.shared).filter(function (i) { return i.id === id; })[0]; }
  function replace(item) {
    var n = S.mine.map(function (i) { return i.id; }).indexOf(item.id);
    if (n < 0) S.mine.push(item); else S.mine[n] = item;
  }

  /* ================================================================ */
  /* 画面の切り替え                                                    */
  /* ================================================================ */
  var TABS = ['home', 'divide', 'steps', 'list', 'add', 'voice', 'settings'];
  function go(tab) {
    S.tab = tab;
    $('#t-shared').hidden = true;
    TABS.forEach(function (t) { $('#t-' + t).hidden = t !== tab; });
    $$('#tabs button').forEach(function (b) {
      if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    if (tab !== 'add') mic.stop(true);
    $('#case-bar').hidden = ['home', 'divide', 'steps'].indexOf(tab) < 0;
    drawCases(); render();
    window.scrollTo(0, 0);
  }
  function render() {
    if (!S.me) return;
    if (S.tab === 'home') renderHome();
    if (S.tab === 'divide') renderDivide();
    if (S.tab === 'steps') renderSteps();
    if (S.tab === 'list') renderList();
    if (S.tab === 'add') renderForm();
    if (S.tab === 'voice') renderVoice();
    if (S.tab === 'settings') renderSettings();
  }
  $('#tabs').addEventListener('click', function (e) {
    var b = e.target.closest('[data-tab]'); if (!b) return;
    if (b.dataset.tab === 'add' && S.editing) resetForm();
    go(b.dataset.tab);
  });

  window.onAuthLost = function (e) {
    A.auth.clear();
    toast(e.message, true);
    setTimeout(function () { location.href = 'index.html'; }, 1800);
  };

  /* ================================================================ */
  /* 見通し                                                            */
  /* ================================================================ */
  function emptyCase() {
    return { id: 'c_' + Math.random().toString(36).slice(2, 14).padEnd(8, '0'), name: '', spouse: false, children: 0, adopted: 0, parents: 0, siblings: 0,
      knownDate: '', deathDate: '', spouseRate: null, done: [] };
  }
  function cur() { return S.me.cases.filter(function (c) { return c.id === S.caseId; })[0] || S.me.cases[0] || null; }
  /** どの相続にも結び付いていない資産は、最初の相続に入れる */
  function caseItems(c) {
    var ids = S.me.cases.map(function (x) { return x.id; });
    return S.mine.filter(function (i) {
      return i.type === 'asset' && (!c || i.caseId === c.id || (ids.indexOf(i.caseId) < 0 && c.id === ids[0]));
    });
  }

  function drawCases() {
    var c = cur();
    $('#case-select').innerHTML = S.me.cases.length
      ? S.me.cases.map(function (x) { return '<option value="' + esc(x.id) + '"' + (c && x.id === c.id ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('')
      : '<option>まだありません</option>';
    $('#case-new').hidden = !S.me.cases.length;
  }

  function renderHome() {
    var c = cur(), items = caseItems(c), t = today();
    renderAlerts(t);

    /* 期限 */
    var dl = c ? Tax.deadlines(c) : [], box = $('#deadline');
    if (!dl.length) {
      box.innerHTML = '<p class="notice" style="margin-top:1.2rem">' + (c ? '亡くなった日を入れると、申告と納税などの期限がここに出ます。' : 'まず「家族構成と日付」を入れてください。期限と相続税の目安を計算できるようになります。') + '</p>';
    } else {
      var start = c.knownDate || c.deathDate, end = dl[2].date, all = Tax.daysBetween(start, end), gone = Tax.daysBetween(start, t);
      var x = Math.max(0, Math.min(100, gone / all * 100)), left = Tax.daysBetween(t, end);
      box.innerHTML = '<div class="ruler" aria-hidden="true"><div class="track"></div>' +
        '<div class="tick start" style="--x:0"><b>はじまり</b><span>' + esc(start.slice(5).replace('-', '/')) + '</span></div>' +
        '<div class="tick" style="--x:30"><b>3か月</b><span>放棄</span></div><div class="tick" style="--x:' + (window.innerWidth < 480 ? 48 : 41) + '"><b>4か月</b><span>準確定</span></div>' +
        '<div class="tick key" style="--x:100"><b>10か月</b><span>' + esc(end.slice(5).replace('-', '/')) + '</span></div>' +
        (gone >= 0 && left >= 0 ? '<div class="tick now" style="--x:' + x + '"><b>今日</b><span>あと' + left + '日</span></div>' : '') + '</div>' +
        '<div class="dl">' + dl.map(function (d) {
          var n = Tax.daysBetween(t, d.date), done = (c.done || []).indexOf(d.id) >= 0;
          return '<div class="' + (d.id === 'tax' ? 'key' : '') + '"><span>' + d.name + '</span><b>' + jdate(d.date) + '</b><small' + (!done && n < 0 ? ' class="late"' : '') + '>' +
            (done ? '済み' : n < 0 ? '目安の期限を' + -n + '日過ぎています' : 'あと' + n + '日') + '（' + d.where + '）</small>' +
            '<label class="check"><input type="checkbox" data-done="' + d.id + '"' + (done ? ' checked' : '') + '><span>済んだ</span></label></div>';
        }).join('') + '</div><p class="fine">期限は目安です。土日、祝日、年末年始に当たるときは、次の開庁日で表示しています（相続登記を除く）。当てはまらない手続きは「済んだ」にすると、お知らせが消えます。</p><div class="actions"><button type="button" data-jump="steps">手続きの順番と相談先を見る</button></div>';
    }

    renderCalc(c, items, t);
    renderHoldings(items);
    renderEarth();
  }

  function renderAlerts(t) {
    var list = [];
    S.me.cases.forEach(function (c) {
      Tax.deadlines(c).forEach(function (d) {
        var n = Tax.daysBetween(t, d.date);
        if (n <= 60 && (c.done || []).indexOf(d.id) < 0) list.push({ n: n, text: c.name + 'の「' + d.name + '」', date: d.date });
      });
    });
    S.mine.forEach(function (i) {
      if (i.type !== 'event' || i.done || !i.date) return;
      var n = Tax.daysBetween(t, i.date), pay = i.kind === 'tax' || i.kind === 'property_tax';
      if (n <= (pay ? 60 : 14) && (pay || n >= 0)) list.push({ n: n, text: i.title + (i.amount ? '（' + man(i.amount) + '）' : ''), date: i.date, id: i.id });
    });
    list.sort(function (a, b) { return a.n - b.n; });
    $('#alerts').innerHTML = list.slice(0, 6).map(function (a) {
      return '<div class="alert"><span><b>' + (a.n < 0 ? '期限を' + -a.n + '日過ぎています' : a.n === 0 ? '今日です' : 'あと' + a.n + '日') + '</b>　' + esc(a.text) + '</span><span>' + jdate(a.date) +
        (a.id ? ' <button type="button" class="link" data-paid="' + esc(a.id) + '">済んだ</button>' : '') + '</span></div>';
    }).join('');
  }

  function renderCalc(c, items, t) {
    var box = $('#calc');
    if (!c || !Tax.heirs(c).count) {
      box.innerHTML = '<h2>相続税の概算</h2><p>配偶者の有無や子の人数を入れると、基礎控除と相続税の目安が出ます。</p><div class="actions"><button type="button" class="primary" data-case-edit>家族構成を入れる</button></div>';
      return;
    }
    var e = Tax.estimate(c, items, t), r = e.result, row = function (n, v, cls) { return '<tr class="' + (cls || '') + '"><th>' + n + '</th><td>' + v + '</td></tr>'; };
    var notes = [];
    if (e.mustFile && !r.due) notes.push('納める税額が0円でも、特例や配偶者の軽減を使うには申告が必要です。');
    if (e.cut) notes.push('「小規模宅地等の特例」を使わない場合の目安は' + man(e.noCut.due) + 'です。住む人や分け方などの要件を満たさないと使えません。');
    if (r.credit) notes.push('配偶者の軽減は、原則として申告期限までに遺産の分け方が決まっていることが条件です。');
    if (e.gift.total) notes.push(jdate(e.gift.from) + '以後の贈与を足しています。相続で財産を受け取らない人への贈与は、足さない場合があります。すでに納めた贈与税は引いていません。');
    if (items.some(function (i) { return Tax.recentRental(i, t); })) notes.push('取得から5年以内の賃貸不動産があります。2027年1月1日以後の相続では、評価額が上がる可能性があります。');
    if (r.surcharge) notes.push('兄弟姉妹が受け取る分には、2割の加算が入っています。');
    box.innerHTML = '<h2>相続税の概算</h2><table><tbody>' +
      row('財産の合計', yen(e.plus)) +
      (e.insurance + e.retirement + e.exemptUsed ? row('保険金・退職金<br><small>非課税 ' + man(e.exemptUsed) + 'を引いた後</small>', yen(e.insurance + e.retirement)) : '') +
      (e.cut ? row('自宅の土地の減額', '−' + yen(e.cut)) : '') +
      (e.minus ? row('借入・葬式費用', '−' + yen(e.minus)) : '') +
      (e.gift.total ? row('生前贈与の加算', yen(e.gift.total)) : '') +
      row('課税価格', yen(e.net), 'sumrow') +
      row('基礎控除<br><small>3,000万円＋600万円×' + e.heirs.count + '人</small>', '−' + yen(e.base)) +
      row('課税される遺産', yen(e.taxable), 'sumrow') +
      row('相続税の総額', yen(r.total)) +
      (r.credit ? row('配偶者の税額軽減<br><small>配偶者が' + Math.round(r.spouseRate * 1000) / 10 + '%を受け取る場合</small>', '−' + yen(r.credit)) : '') +
      (r.surcharge ? row('2割加算', yen(r.surcharge)) : '') +
      row('家族全員で納める目安', yen(r.due), 'due') + '</tbody></table>' +
      (notes.length ? '<ul>' + notes.map(function (n) { return '<li>' + n + '</li>'; }).join('') + '</ul>' : '') +
      '<div class="actions"><button type="button" data-jump="divide">分け方の案を見る</button></div><p class="fine">自分が登録した資産だけで計算しています。税率などは' + Tax.RULES.checked + 'に確認したものです。申告の前に税理士か税務署に確認してください。</p>';
  }

  function renderHoldings(items) {
    var g = {};
    items.forEach(function (i) { if (i.amount) g[i.kind] = (g[i.kind] || 0) + i.amount; });
    var rows = KINDS.asset.filter(function (k) { return g[k[0]]; }).sort(function (a, b) { return g[b[0]] - g[a[0]]; });
    var max = Math.max.apply(null, rows.map(function (k) { return g[k[0]]; }).concat(1));
    $('#holdings').innerHTML = '<h2>財産の内訳</h2>' + (rows.length ? rows.map(function (k) {
      var neg = k[0] === 'debt' || k[0] === 'funeral';
      return '<div class="bar"><span>' + k[1] + '</span><i class="' + (neg ? 'neg' : '') + '" style="width:' + (g[k[0]] / max * 100) + '%"></i><b>' + (neg ? '−' : '') + man(g[k[0]]) + '</b></div>';
    }).join('') : '<p>まだ資産がありません。通知書の写真や声から登録できます。</p><button type="button" data-go-add>資産を登録する</button>');
  }

  /* ---- Google Earth Studio ---- */
  function film(url, title) {
    var id = /^https:\/\/drive\.google\.com\/(?:file\/d\/|(?:open|uc)\?(?:[^#]*&)?id=)([\w-]{10,})/.exec(url);
    if (id) return '<iframe src="https://drive.google.com/file/d/' + id[1] + '/preview" allow="fullscreen" allowfullscreen loading="lazy" title="' + esc(title) + 'の映像"></iframe>';
    if (/^(https:\/\/|media\/)[^\s]+\.(mp4|webm)(\?.*)?$/i.test(url)) return '<video src="' + esc(url) + '" controls playsinline preload="metadata"></video>';
    if (/^https:\/\//.test(url)) return '<p><a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">映像を別の画面で開く</a></p>';
    return '';
  }
  function earthLink(a) { return a ? '<a href="https://earth.google.com/web/search/' + encodeURIComponent(a) + '" target="_blank" rel="noopener noreferrer">Google Earthでこの場所を見る</a>' : ''; }
  function renderEarth() {
    var l = S.mine.concat(S.shared).filter(function (i) { return i.video || (i.address && i.type === 'asset'); });
    $('#earth').innerHTML = '<h2>空から見る不動産</h2>' + (l.length ? '<div class="films">' + l.map(function (i) {
      return '<div class="film">' + (i.video ? film(i.video, i.title) : '') + '<h3>' + esc(i.title) + '</h3><p>' + esc(i.address) + '</p>' + earthLink(i.address) + '</div>';
    }).join('') + '</div>' : '<p>不動産に所在地や、Google Earth Studioで作った映像を付けると、ここで見られます。</p>');
  }

  $('#case-select').onchange = function (e) { S.caseId = e.target.value; A.local.set('souzoku-mitooshi.case', S.caseId); render(); };
  $('#t-home').addEventListener('click', function (e) {
    var g = e.target.closest('[data-jump]'); if (g) go(g.dataset.jump);
    if (e.target.closest('[data-case-edit]')) editCase(cur());
    if (e.target.closest('[data-go-add]')) go('add');
    var p = e.target.closest('[data-paid]');
    if (p) busy(p, '保存中', async function () {
      var i = Object.assign({}, find(p.dataset.paid), { done: true });
      replace((await api('saveItem', { item: i })).item); renderHome(); toast('済みにしました');
    });
  });
  $('#deadline').addEventListener('change', function (e) {
    var id = e.target.dataset.done; if (!id) return;
    var c = cur(), on = e.target.checked;
    busy(null, '', async function () {
      var cases = S.me.cases.map(function (x) {
        return x.id !== c.id ? x : Object.assign({}, x, { done: (x.done || []).filter(function (d) { return d !== id; }).concat(on ? id : []) });
      });
      try { S.me = (await api('saveCases', { cases: cases })).me; } finally { renderHome(); }
    });
  });

  /* ---- 家族構成 ---- */
  var caseEditing;
  function editCase(c) {
    caseEditing = c || emptyCase();
    var f = $('#f-case').elements;
    ['name', 'deathDate', 'knownDate'].forEach(function (k) { f[k].value = caseEditing[k] || ''; });
    ['children', 'adopted', 'parents', 'siblings'].forEach(function (k) { f[k].value = caseEditing[k] || 0; });
    f.spouse.checked = caseEditing.spouse;
    f.spouseRate.value = caseEditing.spouseRate === null || caseEditing.spouseRate === undefined ? '' : caseEditing.spouseRate;
    $('#case-del').hidden = !c;
    $('#f-case .error').textContent = '';
    A.openDialog('d-case');
  }
  $('#case-edit').onclick = function () { editCase(cur()); };
  $('#case-new').onclick = function () { editCase(null); };
  async function saveCases(cases) { S.me = (await api('saveCases', { cases: cases })).me; $('#d-case').close(); drawCases(); render(); }
  $('#f-case').onsubmit = function (e) {
    e.preventDefault();
    var f = e.target.elements, c = Object.assign({}, caseEditing);
    busy($('.primary', e.target), '保存しています', async function () {
      if (f.knownDate.value && f.deathDate.value && f.knownDate.value < f.deathDate.value) throw { code: 'INPUT', message: '「知った日」が「亡くなった日」より前になっています。' };
      c.name = f.name.value.trim() || '相続' + (S.me.cases.length + 1);
      c.deathDate = f.deathDate.value; c.knownDate = f.knownDate.value; c.spouse = f.spouse.checked;
      ['children', 'adopted', 'parents', 'siblings'].forEach(function (k) { c[k] = Number(f[k].value) || 0; });
      c.spouseRate = f.spouseRate.value === '' ? null : Number(f.spouseRate.value);
      var others = S.me.cases.slice(), n = others.map(function (x) { return x.id; }).indexOf(c.id);
      if (n < 0) others.push(c); else others[n] = c;
      S.caseId = c.id;
      await saveCases(others);
      toast('保存しました');
    }, $('.error', e.target));
  };
  $('#case-del').onclick = function (e) {
    if (!confirm('「' + caseEditing.name + '」の家族構成と日付を消します。登録した資産は残り、ほかの相続に入ります。')) return;
    busy(e.target, '消しています', function () { return saveCases(S.me.cases.filter(function (x) { return x.id !== caseEditing.id; })); }, $('#f-case .error'));
  };

  /* ================================================================ */
  /* 分け方の案                                                        */
  /* ================================================================ */
  var DV = { caseId: '', plan: null };
  function renderDivide() {
    var c = cur(), items = caseItems(c), box = $('#dv-body');
    if (!c || Division.people(c).length < 2) {
      box.innerHTML = '<p class="notice">' + (c && Division.people(c).length ? '相続人が1人なので、分け方の案はありません。' : 'まず家族構成を入れてください。') + '</p><div class="actions"><button type="button" class="primary" data-dv="case">家族構成を入れる</button></div>';
      return;
    }
    if (!items.some(function (i) { return i.amount && (Division.HARD[i.kind] || Division.EASY[i.kind]); })) {
      box.innerHTML = '<p class="notice">金額の入った財産がまだありません。登録すると、分け方の案を自動で作ります。</p><div class="actions"><button type="button" class="primary" data-tab-go="add">財産を登録する</button></div>';
      return;
    }
    var ps = Division.people(c), list = Division.plans(c, items, today());
    if (DV.caseId !== c.id || !DV.plan || DV.plan.target.length !== ps.length) {
      DV.caseId = c.id;
      var sv = c.plan;
      DV.plan = sv && sv.target.length === ps.length ? { id: sv.id, target: sv.target.map(function (x) { return x / 100; }), holder: Object.assign({}, sv.holder), even: sv.even } : clonePlan(list[0].plan);
    }
    var second = list[0].result.second !== null;
    box.innerHTML = '<h2>自動で作った案</h2><div class="plans">' + list.map(function (p) {
      var on = DV.plan.id === p.id;
      return '<button type="button" class="plan" aria-pressed="' + on + '" data-plan="' + p.id + '"><b>' + p.name + '</b><span>' + p.note + '</span><span class="pt">今回の相続税<strong>' + about(p.result.tax) + '</strong></span>' +
        (second ? '<span class="pt">配偶者の次の相続税<strong>' + about(p.result.second) + '</strong></span><span class="pt">合計<strong>' + about(p.result.tax + p.result.second) + '</strong></span>' : '') + '</button>';
    }).join('') + '</div>' + (second ? '<p class="fine">「配偶者の次の相続税」は、配偶者が今回受け取った分をそのまま残して亡くなった場合の目安です。配偶者が前から持っている財産や、暮らしで使う分は入っていません。</p>' : '') +
      '<h2 class="gap">受け取る内容</h2><div id="dv-detail"></div>';
    drawDivide();
  }
  function clonePlan(p) { return { id: p.id, target: p.target.slice(), holder: Object.assign({}, p.holder), even: p.even !== false }; }
  function pct(x) { return String(Math.round(x * 1000) / 10); }

  function drawDivide() {
    var c = cur(), items = caseItems(c), ps = Division.people(c), r = Division.evaluate(c, items, DV.plan, today()), notes = [];
    var opt = function (sel, pool) {
      return (pool ? '<option value="pool"' + (sel === 'pool' ? ' selected' : '') + '>割合に合わせて分ける</option>' : '') + ps.map(function (p, i) { return '<option value="' + i + '"' + (sel === i ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('');
    };
    var has = function (k) { return r.rows.some(function (x) { return Math.abs(x[k]) >= 1; }); };
    var row = function (n, f, cls) { return '<tr class="' + (cls || '') + '"><th scope="row">' + n + '</th>' + r.rows.map(function (x) { return '<td>' + f(x) + '</td>'; }).join('') + '</tr>'; };
    var m0 = function (v) { return Math.abs(v) < 5000 ? '0円' : (v < 0 ? '−' : '') + about(Math.abs(v)); };

    r.rows.forEach(function (x) {
      if (x.ready < -10000) notes.push('<b>' + esc(x.person.name) + '</b>さんは、受け取る現金だけでは代償金や税などに' + about(-x.ready) + 'ほど足りません。自分のお金で払えるか、割り当てを変えるかを考える必要があります。');
      if (x.short) notes.push('<b>' + esc(x.person.name) + '</b>さんの受け取る分は、遺留分の目安（' + about(x.reserve) + '）を下回ります。全員が納得していれば成り立ちます。');
      if (x.cut && x.person.role !== 'spouse') notes.push('<b>' + esc(x.person.name) + '</b>さんが自宅の土地を受け取る場合、小規模宅地等の特例は、同居していたことなどの条件を満たすときだけ使えます。');
    });
    if (has('named')) notes.push('死亡保険金と死亡退職金は、受取人が決まっている財産です。遺産分割の対象には入れず、税の計算にだけ入れています。');
    if (has('debt')) notes.push('借入と葬式費用は、法定相続分で負担するものとして計算しています。');
    if (r.rows.some(function (x) { return x.cut; })) notes.push('自宅の土地の減額を、その土地を受け取る人に当てています。そのため「見通し」の概算とは税額が違うことがあります。');

    $('#dv-detail').innerHTML = '<div class="scroll"><table class="dv"><thead><tr><td></td>' + r.rows.map(function (x) { return '<th scope="col">' + esc(x.person.name) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      row('不動産など', function (x) { return m0(x.hard); }) + row('現金・預金・株', function (x) { return m0(x.cash); }) +
      (has('comp') ? row('代償金<br><small>−は払う人</small>', function (x) { return m0(x.comp); }) : '') +
      row('遺産から受け取る分', function (x) { return m0(x.gets) + '<br><small>' + (r.total ? pct(x.gets / r.total) : 0) + '%</small>'; }, 'sumrow') +
      (has('named') ? row('保険金・退職金', function (x) { return m0(x.named); }) : '') + (has('debt') ? row('借入・葬式費用', function (x) { return m0(-x.debt); }) : '') +
      row('相続税の目安', function (x) { return about(x.tax); }, 'taxrow') + row('引いた後に残る分', function (x) { return m0(x.after); }, 'sumrow') + '</tbody></table></div>' +
      (notes.length ? '<ul class="notes">' + notes.map(function (n) { return '<li>' + n + '</li>'; }).join('') + '</ul>' : '') +
      '<h2 class="gap">案を調整する</h2><div class="cols even"><div><h3>目標の割合</h3><div class="ratio">' + ps.map(function (p, i) {
        return '<label>' + esc(p.name) + '<span class="unit"><input data-ratio="' + i + '" inputmode="decimal" value="' + pct(DV.plan.target[i]) + '"><i>%</i></span></label>';
      }).join('') + '</div><p class="error" id="dv-err" role="alert"></p><button type="button" data-dv="ratio">この割合で計算する</button>' +
      '<label class="check"><input type="checkbox" id="dv-even"' + (DV.plan.even ? ' checked' : '') + '><span>割り当てで生まれる差を、代償金でならす</span></label>' +
      '<details><summary>相続人の名前を付ける</summary><div class="ratio">' + ps.map(function (p, i) { return '<label>' + p.label + '<input data-name="' + i + '" maxlength="20" value="' + esc(c.names && c.names[i] || '') + '"></label>'; }).join('') + '</div><button type="button" data-dv="names">名前を保存する</button></details></div>' +
      '<div><h3>だれが受け取るか</h3>' + items.filter(function (i) { return r.holder[i.id] !== undefined && i.amount; }).map(function (i) {
        return '<label class="who"><span>' + esc(i.title) + '<small>' + kindName(i) + '　' + man(i.amount) + (Division.NAMED[i.kind] ? '　受取人' : i.kind === 'gift' ? '　もらった人' : '') + '</small></span><select data-holder="' + esc(i.id) + '">' + opt(r.holder[i.id], Division.EASY[i.kind] || Division.HARD[i.kind]) + '</select></label>';
      }).join('') + '</div></div>' +
      '<div class="actions"><button type="button" class="primary" data-dv="save">この案を保存する</button><button type="button" data-dv="memo">家族に見せるメモにする</button></div>' +
      '<p class="fine">計算の例であり、分け方をすすめるものではありません。実際の分け方は、遺言書があればその内容が基本になり、なければ相続人全員の話し合いで決めます。税額は特例の条件や評価で変わるので、協議書を作る前に税理士や弁護士に確認してください。</p>';
  }

  function planText() {
    var c = cur(), items = caseItems(c), r = Division.evaluate(c, items, DV.plan, today()), ps = r.rows.map(function (x) { return x.person.name; });
    return ['「' + c.name + '」の分け方の案（' + jdate(today()) + '時点の計算例）', ''].concat(r.rows.map(function (x, n) {
      var own = items.filter(function (i) { return r.holder[i.id] === n && i.kind !== 'gift'; }).map(function (i) { return i.title; });
      return '■ ' + ps[n] + '\n受け取るもの：' + own.concat(x.cash ? ['現金・預金・株から' + about(x.cash)] : []).join('、') + (Math.abs(x.comp) >= 1 ? '\n代償金：' + (x.comp < 0 ? '払う ' : '受け取る ') + about(Math.abs(x.comp)) : '') +
        '\n遺産から受け取る分：' + about(x.gets) + '（' + (r.total ? pct(x.gets / r.total) : 0) + '%）\n相続税の目安：' + about(x.tax) + '\n';
    })).concat(['相続税の合計の目安：' + about(r.tax), 'これは話し合いのための計算例です。決まった内容ではありません。']).join('\n');
  }
  async function saveCase(patch) {
    var c = cur();
    S.me = (await api('saveCases', { cases: S.me.cases.map(function (x) { return x.id === c.id ? Object.assign({}, x, patch) : x; }) })).me;
  }
  function planOut() { return { id: DV.plan.id, target: DV.plan.target.map(function (x) { return x * 100; }), holder: DV.plan.holder, even: DV.plan.even }; }

  $('#t-divide').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    if (b.dataset.plan) {
      DV.plan = clonePlan(Division.plans(cur(), caseItems(cur()), today()).filter(function (p) { return p.id === b.dataset.plan; })[0].plan);
      renderDivide(); $('[data-plan="' + DV.plan.id + '"]').focus();
    }
    var a = b.dataset.dv;
    if (a === 'case') editCase(cur());
    if (a === 'ratio') {
      var v = $$('[data-ratio]').map(function (i) { return Number(toHalf(i.value)); }), t = v.reduce(function (s, x) { return s + x; }, 0);
      if (v.some(function (x) { return !(x >= 0); }) || Math.abs(t - 100) > 0.5) { $('#dv-err').textContent = '割合の合計を100%にしてください（今は' + (isNaN(t) ? '数字でないものがあります' : Math.round(t * 10) / 10 + '%') + '）。'; return; }
      DV.plan.target = v.map(function (x) { return x / t; }); DV.plan.id = 'custom'; renderDivide();
    }
    if (a === 'names') busy(b, '保存しています', async function () { await saveCase({ names: $$('[data-name]').map(function (i) { return i.value.trim(); }) }); renderDivide(); toast('名前を保存しました'); });
    if (a === 'save') busy(b, '保存しています', async function () { await saveCase({ plan: planOut() }); toast('この案を保存しました'); });
    if (a === 'memo') busy(b, '作っています', async function () {
      var r = await api('saveItem', { item: { type: 'memo', kind: 'memo', title: cur().name + 'の分け方の案', memo: planText(), date: today() } });
      replace(r.item); S.scope = 'mine'; go('list'); openShare(r.item, S.me.contacts.length ? 'selected' : 'private');
    });
  });
  $('#t-divide').addEventListener('change', function (e) {
    var h = e.target.dataset.holder;
    if (h) { DV.plan.holder[h] = e.target.value === 'pool' ? 'pool' : Number(e.target.value); DV.plan.id = 'custom'; renderDivide(); $('[data-holder="' + h + '"]').focus(); }
    if (e.target.id === 'dv-even') { DV.plan.even = e.target.checked; drawDivide(); $('#dv-even').focus(); }
  });

  /* ================================================================ */
  /* 手続きの案内                                                      */
  /* ================================================================ */
  function stepDue(s, c) {
    var base = c && (c.knownDate || c.deathDate); if (!base || !s.due) return '';
    var d = Tax.after(base, s.due, s.roll);
    return s.id === 'registry' && d < '2027-03-31' ? '2027-03-31' : d;
  }
  function renderSteps() {
    var P = Procedures, c = cur(), dead = !!(c && (c.deathDate || c.knownDate)), done = c && c.done || [], t = today();
    var adv = {}; P.advisers.forEach(function (a) { adv[a.id] = a; });
    var next = dead && P.steps.filter(function (s) { return stepDue(s, c) && done.indexOf(s.id) < 0 && s.phase !== 'before'; }).sort(function (a, b) { return stepDue(a, c) < stepDue(b, c) ? -1 : 1; }).filter(function (s) { return stepDue(s, c) >= t; })[0];
    $('#st-body').innerHTML = (dead ? '<p class="notice">「' + esc(c.name) + '」の日付で期限を計算しています。' + (next ? '次の目安は<b>' + next.name + '</b>、' + jdate(stepDue(next, c)) + '（あと' + Tax.daysBetween(t, stepDue(next, c)) + '日）です。' : '') + '</p>'
        : '<p class="notice">亡くなった日を入れると、それぞれの期限を日付で表示します。<button type="button" class="link" data-st="case">家族構成と日付を入れる</button></p>') +
      P.phases.filter(function (p) { return !(dead && p.living); }).map(function (p) {
        return '<section class="phase"><h2>' + p.name + '</h2>' + P.steps.filter(function (s) { return s.phase === p.id; }).map(function (s) {
          var d = stepDue(s, c), ok = done.indexOf(s.id) >= 0, n = d ? Tax.daysBetween(t, d) : 0, a = adv[s.who];
          return '<details class="step' + (ok ? ' ok' : '') + '"' + (next && next.id === s.id ? ' open' : '') + '><summary><b>' + s.name + '</b><span>' + (ok ? '済み' : d ? jdate(d) + (n < 0 ? '<em>期限の目安を過ぎています</em>' : 'まで') : s.limit || '') + '</span></summary>' +
            '<p>' + s.what + '</p><dl>' + (s.limit ? '<dt>時期</dt><dd>' + s.limit + '</dd>' : '') + '<dt>行くところ</dt><dd>' + s.where + '</dd>' + (s.docs ? '<dt>持ち物・書類</dt><dd>' + s.docs + '</dd>' : '') + (a ? '<dt>相談先</dt><dd>' + a.pro + '</dd>' : '') + '</dl>' +
            (s.link ? '<p><a href="' + s.link + '" target="_blank" rel="noopener noreferrer">公式の案内を見る</a></p>' : '') +
            (c ? '<label class="check"><input type="checkbox" data-step="' + s.id + '"' + (ok ? ' checked' : '') + '><span>済んだ、または当てはまらない</span></label>' : '') + '</details>';
        }).join('') + '</section>';
      }).join('') +
      '<section class="phase"><h2>困ったときの相談先</h2><div class="advs">' + P.advisers.map(function (a) {
        return '<div><h3>' + a.name + '</h3><p><b>' + a.pro + '</b></p><p>' + a.ask + '</p><p>' + a.free + '</p>' + (a.link ? '<p><a href="' + a.link + '" target="_blank" rel="noopener noreferrer">案内を見る</a></p>' : '') + '</div>';
      }).join('') + '</div></section><p class="fine">' + P.checked + 'に確認した一般的な案内です。必要な手続きや書類は、家族の状況や市区町村で変わります。期限は目安なので、早めに窓口で確かめてください。</p>';
  }
  $('#st-body').addEventListener('click', function (e) { if (e.target.closest('[data-st=case]')) editCase(cur()); });
  $('#st-body').addEventListener('change', function (e) {
    var id = e.target.dataset.step; if (!id) return;
    var on = e.target.checked;
    busy(null, '', async function () {
      try { await saveCase({ done: (cur().done || []).filter(function (d) { return d !== id; }).concat(on ? id : []) }); } finally { renderSteps(); }
    });
  });

  /* ================================================================ */
  /* AIのモードと思考レベル                                            */
  /* ================================================================ */
  var aiMode = A.local.get('souzoku-mitooshi.mode') || C.DEFAULT_MODE, aiThink = A.local.get('souzoku-mitooshi.think') || C.DEFAULT_THINKING;
  function mode() {
    var m = C.MODES.filter(function (x) { return x.id === aiMode; })[0];
    return m && !(m.locked && !(S.me && S.me.canUseLocked)) ? m : C.MODES.filter(function (x) { return x.id === C.DEFAULT_MODE; })[0];
  }
  /** モードと用途から、APIに渡す指定を組み立てる */
  function ai(purpose) {
    var key = mode().model || C.AUTO_MODE_MAP[purpose] || 'helium';
    return { mode: mode().id, model: C.GEMINI_MODEL_VERSIONS[key], thinking: aiThink };
  }
  function renderAi() {
    var m = mode(), lv = C.THINKING_LEVELS.filter(function (x) { return x.id === aiThink; })[0] || C.THINKING_LEVELS[0];
    $('#ai-now').textContent = m.name + '／' + lv.name;
    $('.ai-chip').setAttribute('aria-label', 'AIのモード：' + m.name + '、思考レベル：' + lv.name);
    $('#ai-modes').innerHTML = C.MODES.map(function (x) {
      var off = x.locked && !S.me.canUseLocked;
      return '<label><input type="radio" name="ai-mode" value="' + x.id + '"' + (x.id === m.id ? ' checked' : '') + (off ? ' disabled' : '') + '><span><b>' + x.name + '</b>' +
        (x.isNew ? '<span class="new">New</span>' : '') + (x.locked ? ' <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" role="img" aria-label="鍵つき"><rect x="4" y="11" width="16" height="10" rx="1"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>' : '') +
        '<small>' + x.note + (x.engine ? '（' + x.engine + '）' : '') + '</small></span></label>';
    }).join('');
    $('#ai-levels').innerHTML = C.THINKING_LEVELS.map(function (x) {
      return '<label><input type="radio" name="ai-think" value="' + x.id + '"' + (x.id === lv.id ? ' checked' : '') + '><span><b>' + x.name + '</b><small>' + x.note + '</small></span></label>';
    }).join('');
  }
  $('#d-ai').addEventListener('change', function (e) {
    if (e.target.name === 'ai-mode') { aiMode = e.target.value; A.local.set('souzoku-mitooshi.mode', aiMode); }
    if (e.target.name === 'ai-think') { aiThink = e.target.value; A.local.set('souzoku-mitooshi.think', aiThink); }
    var v = e.target.value, n = e.target.name;
    renderAi();
    $('#d-ai input[name=' + n + '][value=' + v + ']').focus();
  });
  function tellModel(r) { if (r.downgraded) toast('選んだモードが今は使えないため、別のモデル（' + r.model + '）で答えました'); }

  function summary() {
    var c = cur(); if (!c) return null;
    var e = Tax.estimate(c, caseItems(c), today()), r = e.result;
    return {
      相続の名前: c.name, 法定相続人の数: e.heirs.count, 配偶者: c.spouse ? 'いる' : 'いない', 財産の合計: man(e.plus),
      保険金と退職金の課税分: man(e.insurance + e.retirement), 自宅の土地の減額: man(e.cut), 借入と葬式費用: man(e.minus), 生前贈与の加算: man(e.gift.total),
      課税価格: man(e.net), 基礎控除: man(e.base), 課税される遺産: man(e.taxable), 相続税の総額: man(r.total),
      配偶者の税額軽減: man(r.credit), 家族全員で納める目安: man(r.due), 申告の要否の目安: e.mustFile ? '必要になる見込み' : '基礎控除の範囲内',
      期限: Tax.deadlines(c).map(function (d) { return d.name + ' ' + jdate(d.date); })
    };
  }
  $('#ex-go').onclick = function (e) {
    busy(e.currentTarget, 'AIが書いています', async function () {
      var s = summary(); if (!s) throw { code: 'INPUT', message: '先に「家族構成と日付」を入れてください。' };
      var r = await api('explain', { ai: ai('explain'), question: $('#ex-q').value, summary: s });
      var o = $('#ex-out'); o.textContent = r.text; o.hidden = false; tellModel(r);
    });
  };

  /* ================================================================ */
  /* 一覧と共有                                                        */
  /* ================================================================ */
  function renderList() {
    $$('[data-scope]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.scope === S.scope)); });
    var f = $('#flt').value, q = $('#find').value.trim().toLowerCase(), src = S[S.scope];
    var l = src.filter(function (i) { return (!f || i.type === f) && (!q || (i.title + i.memo + i.address + kindName(i)).toLowerCase().indexOf(q) >= 0); });
    l.sort(function (a, b) { return (b.updated || 0) - (a.updated || 0); });
    $('#rows').innerHTML = l.length ? l.map(S.scope === 'mine' ? myRow : function (i) { return '<article class="row">' + body(i) + '</article>'; }).join('')
      : '<div class="empty"><p>' + (src.length ? '条件に合う項目はありません。' : S.scope === 'mine' ? 'まだ登録がありません。' : '共有された項目はありません。相手に、あなたの会員コードを伝えてください。') + '</p>' +
        (!src.length ? '<button type="button" data-tab-go="' + (S.scope === 'mine' ? 'add' : 'settings') + '">' + (S.scope === 'mine' ? '登録する' : '会員コードを見る') + '</button>' : '') + '</div>';
  }
  function body(i) {
    var p = i.photo ? '<button type="button" data-photo="' + esc(i.id) + '">写真を見る</button>' : '', a = i.audio ? '<button type="button" data-audio="' + esc(i.id) + '">音声を聞く</button>' : '';
    return '<div><h3>' + esc(i.title) + '</h3><p class="meta">' + [kindName(i), jdate(i.date), i.done ? '済み' : '', i.shared ? i.ownerNick + 'さんから' : ''].filter(String).map(esc).join('　') + '</p>' +
      (i.address ? '<p class="meta">' + esc(i.address) + '</p>' : '') + (!i.shared && i.val && i.val.amount === i.amount ? '<p class="meta">' + esc(i.val.how) + '試算（' + jdate(i.val.at) + '）</p>' : '') + (i.memo ? '<p class="memo">' + esc(i.memo) + '</p>' : '') + '</div>' +
      '<p class="amt">' + (i.amountHidden ? '<small>金額は非公開</small>' : i.amount !== null ? yen(i.amount) : '') + '</p>' +
      (i.shared && (p || a) ? '<div class="tools">' + p + a + '</div>' : '') + (i.shared ? '' : '');
  }
  function myRow(i) {
    var on = i.share.level !== 'private';
    var who = i.share.level === 'selected' ? S.me.contacts.filter(function (c) { return i.share.members.indexOf(c.id) >= 0; }).map(function (c) { return c.nick; }).join('、') + 'に公開中' : on ? LEVEL[i.share.level] + 'に公開中' : '非公開';
    return '<article class="row">' + body(i) + '<div class="tools"><button type="button" class="sw" role="switch" aria-checked="' + on + '" data-sw="' + esc(i.id) + '">' + esc(who) + '</button>' +
      '<button type="button" data-share="' + esc(i.id) + '">相手を選ぶ</button>' + (on ? '<button type="button" class="line" data-send="' + esc(i.id) + '">LINEなどで送る</button>' : '') +
      (i.photo ? '<button type="button" data-photo="' + esc(i.id) + '">写真を見る</button>' : '') + (i.audio ? '<button type="button" data-audio="' + esc(i.id) + '">音声を聞く</button>' : '') +
      '<button type="button" class="plain" data-edit="' + esc(i.id) + '">直す</button><button type="button" class="plain" data-del="' + esc(i.id) + '">消す</button></div></article>';
  }
  $$('[data-scope]').forEach(function (b) { b.onclick = function () { S.scope = b.dataset.scope; renderList(); }; });
  /* 長いメモは4行だけ出し、押すと全部出す */
  $('#rows').addEventListener('click', function (e) { var m = e.target.closest('.memo'); if (m) m.classList.toggle('all'); });
  $('#flt').onchange = renderList; $('#find').oninput = renderList;

  document.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    var d = b.dataset;
    if (d.tabGo) go(d.tabGo);
    if (d.share) openShare(find(d.share));
    if (d.send) openSend(find(d.send));
    if (d.edit) editItem(find(d.edit));
    if (d.photo) showFile(b, d.photo, 'photo');
    if (d.audio) showFile(b, d.audio, 'audio');
    if (d.sw) toggle(b, find(d.sw));
    if (d.del) {
      var i = find(d.del);
      if (confirm('「' + i.title + '」を消します。写真と音声も消え、元に戻せません。')) busy(b, '消しています', async function () {
        await api('deleteItem', { id: i.id });
        S.mine = S.mine.filter(function (x) { return x.id !== i.id; }); renderList(); toast('消しました');
      });
    }
  });

  /** スイッチ：切るとすぐ非公開。入れると、前に選んだ相手がいればその人たちに、いなければ選ぶ画面を出す。 */
  function toggle(b, i) {
    var off = i.share.level !== 'private';
    var known = i.share.members.filter(function (m) { return S.me.contacts.some(function (c) { return c.id === m; }); });
    if (!off && !known.length) return openShare(i, 'selected');
    busy(b, '変更しています', async function () {
      replace((await api('setShare', { id: i.id, level: off ? 'private' : 'selected', members: i.share.members })).item);
      renderList(); toast(off ? '非公開にしました。前に送ったリンクは使えません' : '選んである相手に公開しました');
    });
  }

  var sharing;
  function openShare(i, level) {
    sharing = i;
    var f = $('#f-share');
    $('#share-name').textContent = i.title;
    f.elements.level.value = level || i.share.level;
    ['amount', 'files', 'place'].forEach(function (k) { f.elements[k].checked = i.share[k]; });
    $('#share-members').innerHTML = S.me.contacts.length ? S.me.contacts.map(function (c) {
      return '<label class="check"><input type="checkbox" name="m" value="' + esc(c.id) + '"' + (i.share.members.indexOf(c.id) >= 0 ? ' checked' : '') + '><span>' + esc(c.nick) + '</span></label>';
    }).join('') : '<p>まだ相手がいません。</p><button type="button" id="to-contacts">設定で相手を追加する</button>';
    $('.error', f).textContent = '';
    A.openDialog('d-share');
  }
  $('#share-members').addEventListener('click', function (e) { if (e.target.id === 'to-contacts') { $('#d-share').close(); go('settings'); } });
  $('#share-members').addEventListener('change', function () { $('#f-share').elements.level.value = 'selected'; });
  $('#f-share').onsubmit = function (e) {
    e.preventDefault();
    var f = e.target.elements, lv = f.level.value;
    if (lv === 'public' && sharing.share.level !== 'public' && !confirm('会員でない人も、リンクを知っていれば見られるようになります。公開しますか。')) return;
    if (lv === 'members' && sharing.share.level !== 'members' && !confirm('知らない会員も含め、登録会員の全員が見られるようになります。公開しますか。')) return;
    busy($('.primary', e.target), '保存しています', async function () {
      var item = (await api('setShare', {
        id: sharing.id, level: lv, members: $$('[name=m]:checked', e.target).map(function (x) { return x.value; }),
        amount: f.amount.checked, files: f.files.checked, place: f.place.checked
      })).item;
      replace(item); $('#d-share').close(); render();
      toast(lv === 'private' ? '非公開にしました' : '公開しました');
      if (lv !== 'private') openSend(item);
    }, $('.error', e.target));
  };

  function openSend(i) {
    // openExternalBrowser=1 を付けると、LINEの中ではなく普段のブラウザで開く
    var url = new URL('app.html?openExternalBrowser=1#share=' + i.share.token, location.href).href;
    var text = S.me.nick + 'さんから「' + i.title + '」が共有されました。';
    $('#send-note').textContent = i.share.level === 'public' ? 'リンクを受け取った人は、ログインしなくても見られます。' : '相手はログインすると見られます。公開範囲：' + LEVEL[i.share.level];
    $('#send-line').href = 'https://line.me/R/msg/text/?' + encodeURIComponent(text + '\n' + url);
    $('#send-other').hidden = !navigator.share;
    $('#send-other').onclick = function () { navigator.share({ title: C.APP_NAME, text: text, url: url }).catch(function () { }); };
    $('#send-copy').onclick = function () { A.copy(url); };
    A.openDialog('d-send');
  }

  function blobUrl(f) {
    var s = atob(f.data), u = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return URL.createObjectURL(new Blob([u], { type: f.mime }));
  }
  function showFile(b, id, which) {
    busy(b, '開いています', async function () {
      var f = await api('getFile', S.sharedView ? { token: S.sharedView.token, which: which } : { id: id, which: which });
      var u = blobUrl(f);
      $('#photo-full').innerHTML = which === 'audio' ? '<audio controls autoplay src="' + u + '"></audio>' : f.mime === 'application/pdf'
        ? '<iframe src="' + u + '" title="PDF"></iframe><p><a href="' + u + '" target="_blank" rel="noopener">PDFを別の画面で開く</a></p>' : '<img alt="登録した写真" src="' + u + '">';
      var d = A.openDialog('d-photo');
      d.addEventListener('close', function () { $('#photo-full').innerHTML = ''; URL.revokeObjectURL(u); }, { once: true });
    });
  }

  /* ================================================================ */
  /* 登録：フォーム                                                    */
  /* ================================================================ */
  var form = $('#item'), F = form.elements;
  function type() { return F.type.value; }
  function setKinds(k) {
    F.kind.innerHTML = KINDS[type()].map(function (x) { return '<option value="' + x[0] + '">' + x[1] + '</option>'; }).join('');
    if (k) F.kind.value = k;
    if (!F.kind.value) F.kind.selectedIndex = 0;
    syncForm();
  }
  function syncForm() {
    var t = type(), k = F.kind.value;
    $$('[data-for]', form).forEach(function (x) { x.hidden = x.dataset.for.split(' ').indexOf(t) < 0; });
    $$('[data-kind]', form).forEach(function (x) { x.hidden = x.dataset.kind.split(' ').indexOf(k) < 0; });
    $('#date-label').textContent = t === 'event' ? '日付・期限' : k === 'gift' ? '贈与した日' : k === 'rental' ? '取得した日' : '日付（なくてもよい）';
    $('#amount-label').textContent = t === 'event' ? '金額（なくてもよい）' : { land: '相続税評価額', rental: '相続税評価額', building: '固定資産税評価額' }[k] || '金額';
    $('#kind-hint').textContent = HINTS[k] || '';
    readAmount();
  }
  function readAmount() { var n = parseYen(F.amount.value); $('#amount-read').textContent = n ? man(n) : isNaN(n) ? '数字か「300万」の形で入れてください' : ''; }
  $$('[name=type]', form).forEach(function (r) { r.onchange = function () { setKinds(); }; });
  F.kind.onchange = syncForm;
  F.amount.oninput = function () { S.fromNotice = false; readAmount(); showHow(); };
  form.addEventListener('input', function (e) { var l = e.target.closest('.unsure'); if (l) l.classList.remove('unsure'); });

  function renderForm() {
    var v = F.caseId.value;
    F.caseId.innerHTML = S.me.cases.length ? S.me.cases.map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>'; }).join('') : '<option value="">最初の相続</option>';
    F.caseId.value = v && S.me.cases.some(function (c) { return c.id === v; }) ? v : (cur() || { id: '' }).id;
    if (!F.kind.options.length) setKinds();
  }
  function fill(i) {
    F.type.value = i.type; setKinds(i.kind);
    F.title.value = i.title || '';
    F.amount.value = i.amount === null || i.amount === undefined ? '' : i.amount.toLocaleString('ja-JP');
    F.date.value = i.date || ''; F.address.value = i.address || ''; F.area.value = i.area || ''; F.memo.value = i.memo || '';
    if (i.id) { F.residence.checked = i.residence; F.video.value = i.video || ''; F.done.checked = i.done; F.caseId.value = i.caseId; if (!F.caseId.value) F.caseId.selectedIndex = 0; }
    syncForm();
  }
  function resetForm() {
    S.editing = null; S.val = null; S.fromNotice = false; form.reset(); showHow(); clearPhoto(); setKinds();
    $$('.unsure', form).forEach(function (x) { x.classList.remove('unsure'); });
    $('#ai-note').hidden = true; $('#ways').hidden = false; $('#kept-photo').hidden = true;
    $('#add-title').textContent = '登録する'; $('#form-title').textContent = '内容を確かめて登録';
    $('#item-save').textContent = '非公開で登録する'; $('#item-cancel').textContent = '入力を消す';
    $('#mic-text').value = ''; $('.error', form).textContent = '';
    renderForm();
  }
  function editItem(i) {
    resetForm(); go('add');
    S.editing = i; S.val = i.val || null; fill(i); showHow();
    $('#ways').hidden = true;
    $('#add-title').textContent = '登録を直す'; $('#form-title').textContent = i.title;
    $('#item-save').textContent = '変更を保存する'; $('#item-cancel').textContent = 'やめる';
    if (i.photo) { $('#kept-photo').hidden = false; $('#kept-photo').innerHTML = '<label class="check"><input type="checkbox" id="drop-photo"><span>付いている写真を消す</span></label>'; }
  }
  $('#item-cancel').onclick = function () { var e = S.editing; resetForm(); if (e) go('list'); };

  form.onsubmit = function (e) {
    e.preventDefault();
    busy($('#item-save'), '保存しています', async function () {
      var amount = parseYen(F.amount.value), area = F.area.value ? Number(toHalf(F.area.value).replace(/[,㎡]/g, '')) : 0, t = type(), k = F.kind.value;
      var bad = function (m) { throw { code: 'INPUT', message: m }; };
      if (!F.title.value.trim()) bad('名前を入れてください。');
      if (t !== 'memo' && isNaN(amount)) bad('金額は、数字か「300万」の形で入れてください。');
      if (isNaN(area)) bad('面積は数字で入れてください。');
      if (t === 'asset' && k === 'land' && F.residence.checked && !area) bad('特例を試算に入れるには、面積が必要です。');
      var estate = t === 'asset' && ['land', 'building', 'rental'].indexOf(k) >= 0, place = estate || k === 'realestate' || k === 'registry', old = S.editing;
      var r = await api('saveItem', {
        item: { id: old ? old.id : undefined, type: t, kind: t === 'memo' ? 'memo' : k, title: F.title.value, amount: t === 'memo' ? null : amount, date: F.date.value,
          address: place ? F.address.value : '', area: estate ? area : 0, residence: k === 'land' && F.residence.checked,
          video: estate || k === 'realestate' ? F.video.value : '', memo: F.memo.value, caseId: t === 'asset' ? F.caseId.value : '', done: t === 'event' && F.done.checked,
          val: estate && S.val && S.val.amount === amount ? S.val : null },
        photo: S.photo, removePhoto: !!($('#drop-photo') && $('#drop-photo').checked)
      });
      replace(r.item); resetForm(); S.scope = 'mine'; go('list');
      toast(old ? '変更を保存しました' : '非公開で登録しました');
    }, $('.error', form));
  };


  /* ---- 評価額の試算 ---- */
  var V = $('#f-val'), E = V.elements, near = null, valNow = null;
  function num(n) { var s = toHalf(E[n].value).replace(/[,\s㎡円]/g, ''); return s ? Number(s) : 0; }
  function money(n) { return parseYen(E[n].value) || 0; }
  function frac(n) {
    var s = toHalf(E[n].value).replace(/[\s,]/g, '').replace('／', '/'); if (!s) return 1;
    var m = /^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/.exec(s), v = m ? m[1] / m[2] : NaN;
    if (!(v > 0 && v <= 1)) throw { code: 'INPUT', message: '持分は「1/2」のような分数で入れてください。' };
    return v;
  }
  function valKind() { return F.kind.value; }
  function syncVal() {
    var k = valKind(), man = E.isMansion.checked, land = k === 'land' || (k === 'rental' && E.withLand.checked), bld = k !== 'land';
    var use = k === 'land' ? E.use.value : 'rented';
    var on = { rental: k === 'rental', land: land, landonly: k === 'land', house: !man, mansion: man, building: bld, age: bld || man, guess: bld,
      lease: land && use !== 'own', rent: k === 'rental' || (k === 'land' && use === 'rented') };
    $$('[data-v]', V).forEach(function (x) { x.hidden = !x.dataset.v.split(' ').every(function (n) { return on[n]; }); });
    return { land: land, bld: bld, man: man, use: use };
  }
  $('#val-open').onclick = function () {
    V.reset(); near = null; valNow = null;
    var old = S.editing && S.editing.val && S.editing.kind === valKind() ? S.editing.val.input : null;
    if (old) Object.keys(old).forEach(function (n) { if (E[n]) { if (E[n].type === 'checkbox') E[n].checked = old[n] === 'yes'; else E[n].value = old[n]; } });
    if (F.address.value) E.address.value = F.address.value;
    if (F.area.value && valKind() === 'land') E.area.value = F.area.value;
    // 通知書の写真から入った金額は固定資産税評価額なので、換算のもとに使う
    if (S.fromNotice && F.amount.value) E[valKind() === 'land' ? 'landFixed' : 'houseFixed'].value = F.amount.value;
    if (E.landFixed.value || E.line.value) $('details', V).open = true;
    $('#val-out').hidden = $('#val-use').hidden = true; $('.error', V).textContent = '';
    syncVal(); A.openDialog('d-val');
  };
  V.addEventListener('input', function (e) {
    if (e.target.name === 'near') return;
    if (e.target.name === 'address') near = null;
    syncVal(); $('#val-out').hidden = $('#val-use').hidden = true;
  });
  V.onsubmit = function (e) {
    e.preventDefault();
    busy($('button.primary.wide', V), '調べています', async function () {
      var w = syncVal(), bad = function (m) { throw { code: 'INPUT', message: m }; };
      $$('input[inputmode=decimal],input[inputmode=numeric]', V).forEach(function (i) {
        if (i.closest('[hidden]')) return;
        var yen = i.name === 'landFixed' || i.name === 'houseFixed', v = yen ? parseYen(i.value) : num(i.name);
        if (isNaN(v) || v < 0) bad('「' + i.closest('label').firstChild.textContent + '」は数字で入れてください。');
      });
      if (w.land && !num('line') && !money('landFixed')) {
        if (!E.address.value.trim()) bad('土地の所在地を入れてください。路線価か固定資産税評価額でも試算できます。');
        if (!w.man && !num('area')) bad('土地の面積を入れてください。');
        if (!near) near = await api('landPrice', { address: E.address.value });
      } else if (w.land && num('line') && !w.man && !num('area')) bad('路線価で試算するには、土地の面積が必要です。');
      if (w.land && num('ratio') && !money('landFixed')) bad('評価倍率で試算するには、土地の固定資産税評価額が必要です。');
      if (w.man && !(num('site') && E.siteShare.value.trim() && num('own') && num('floors') && num('year'))) bad('マンションの補正には、敷地全体の面積、敷地の持分、専有面積、総階数、建てた年が必要です。');
      if (w.bld && !money('houseFixed') && !(num('year') && (w.man ? num('own') : num('floorArea')))) bad('建物は、固定資産税評価額か、建てた年と床面積を入れてください。');
      if (num('year') && (num('year') < 1868 || num('year') > +today().slice(0, 4))) bad('建てた年は西暦で入れてください。');
      drawVal();
    }, $('.error', V));
  };
  function drawVal() {
    var w = syncVal(), share = frac('share'), years = num('year') ? Valuation.age(num('year'), num('month'), today()) : 0;
    var rent = E.rent.value.trim() ? Math.min(100, num('rent')) / 100 : 1, parts = [], notes = [], sum = 0, how = [], fix = 1;
    if (w.man) {
      var ss = frac('siteShare'), mm = Valuation.mansion({ age: years, floors: num('floors'), floor: num('floor') || 1, site: num('site'), share: ss, own: num('own') });
      fix = mm.rate;
      notes.push(mm.note || '分譲マンションの補正率は' + fix.toFixed(3) + 'です。');
    }
    var row = function (n, sub, v) { return '<tr><th>' + n + '<br><small>' + sub + '</small></th><td>' + yen(v) + '</td></tr>'; };
    var landArea = w.man ? Math.ceil(num('site') * frac('siteShare') * 100 - 1e-7) / 100 : num('area');
    if (w.land) {
      var sel = near && near.points[+(($('[name=near]:checked', V) || {}).value || 0)];
      var l = Valuation.land({ area: landArea, share: share, use: w.use, lease: E.lease.value / 100, rent: rent, line: num('line'), depth: w.man ? 0 : num('depth'), width: w.man ? 0 : num('width'),
        fixed: money('landFixed'), ratio: num('ratio'), koji: sel && sel.price, kojiAll: near && near.points.slice(0, 3).map(function (p) { return p.price; }), mansion: fix });
      if (!l.length) throw { code: 'INPUT', message: '土地の試算に必要な数字が足りません。' };
      parts.push(row('土地（' + l[0].name + '）', l[0].how, l[0].value)); sum += l[0].value; how.push('土地は' + l[0].name);
      if (l[0].id === 'koji') {
        if (l[0].low !== l[0].high) notes.push('近い3地点の価格で計算すると、土地は' + about(l[0].low) + 'から' + about(l[0].high) + 'の幅があります。');
        notes.push('公示地価からの試算は、道路や土地の形の違いを反映しません。路線価図の数字を入れると、より正確になります。');
      }
      if (l[0].id === 'fixed') notes.push('0.7と0.8は全国の目安の割合です。路線価のない地域では、評価倍率を入れてください。');
      l.slice(1).forEach(function (x) { notes.push('参考：' + x.name + '計算すると、土地は' + about(x.value) + 'です。'); });
      var u = Valuation.useRate(w.use, E.lease.value / 100, rent);
      if (u < 1) notes.push('土地の使い方による割合' + (Math.round(u * 1000) / 10) + '%をかけています（借地権割合' + E.lease.value + '%）。');
      if (num('depth') || num('width')) notes.push('奥行と間口の補正は、普通の住宅地の割合です。角地やいびつな形の補正は入っていません。');
    }
    if (w.bld) {
      var b = Valuation.building({ fixed: money('houseFixed'), structure: E.structure.value, floorArea: w.man ? num('own') : num('floorArea'), apartment: w.man || E.apartment.checked, age: years, share: share, rent: valKind() === 'rental' ? rent : 0, mansion: fix });
      parts.push(row('建物（' + b.name + '）', b.how, b.value)); sum += b.value; how.push('建物は' + b.name);
      if (b.id === 'guess') notes.push('建物は、東京法務局が登記に使う単価（令和6年度）から推計しています。地域や設備で変わるので、固定資産税評価額がわかればそちらを入れてください。');
      if (valKind() === 'rental' && rent) notes.push('貸している分として、建物から' + Math.round(rent * 30) + '%を引いています。');
    }
    if (share < 1) notes.push('持分' + E.share.value + 'をかけた後の金額です。');
    if (w.man && valKind() !== 'rental') notes.push(valKind() === 'land' ? 'これはマンションの敷地の分です。部屋の分は、分類を「建物」にして別に登録してください。' : 'これはマンションの部屋の分です。敷地の分は、分類を「土地」にして別に登録してください。');
    var pts = near && w.land && !num('line') && !money('landFixed') ? '<h3>使う公示地価（' + near.year + '年）</h3><p class="fine">「' + esc(near.place) + '」の近くを調べました。場所が違うときは、所在地を直してください。</p><div class="choices">' + near.points.map(function (p, i) {
      return '<label><input type="radio" name="near" value="' + i + '"' + (sel === p ? ' checked' : '') + '><span><b>' + p.price.toLocaleString() + '円/㎡</b><small>' + esc(p.use) + '、約' + (p.distance < 1000 ? p.distance + 'm' : (p.distance / 1000).toFixed(1) + 'km') + '先　' + esc(p.place) + '</small></span></label>';
    }).join('') + '</div><p class="fine">このサービスは、国土交通省不動産情報ライブラリのAPI機能を使用していますが、提供情報の最新性、正確性、完全性等が保証されたものではありません。</p>' : '';
    sum = Math.floor(sum / 1000) * 1000;
    $('#val-out').innerHTML = '<div class="sheet"><table><tbody>' + parts.join('') + '<tr class="due"><th>評価額の目安</th><td>' + yen(sum) + '</td></tr></tbody></table><ul>' + notes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ul></div>' + pts;
    $('#val-out').hidden = $('#val-use').hidden = false;
    valNow = { amount: sum, how: how.join('、'), at: today(), area: w.land ? landArea : 0 };
    $('#val-out').scrollIntoView({ block: 'nearest' });
  }
  $('#val-out').addEventListener('change', function (e) { if (e.target.name === 'near') { var v = e.target.value; drawVal(); $('[name=near][value="' + v + '"]', V).focus(); } });
  $('#val-use').onclick = function () {
    var input = {};
    $$('input[name],select[name]', V).forEach(function (i) { if (i.name === 'near') return; if (i.type === 'checkbox') input[i.name] = i.checked ? 'yes' : 'no'; else if (i.value) input[i.name] = i.value; });
    S.val = { amount: valNow.amount, how: valNow.how, at: valNow.at, input: input };
    S.fromNotice = false;
    F.amount.value = valNow.amount.toLocaleString('ja-JP');
    if (E.address.value && !E.address.closest('[hidden]')) F.address.value = E.address.value;
    if (valNow.area) F.area.value = valNow.area;
    readAmount(); showHow(); $('#d-val').close(); toast('評価額の目安を金額に入れました');
  };
  /** 金額を手で直したら、試算の説明は外す */
  function showHow() { var v = S.val; $('#val-how').textContent = v && parseYen(F.amount.value) === v.amount ? v.how + '試算した目安です（' + jdate(v.at) + '）' : ''; }

  /* ---- 写真 ---- */
  function clearPhoto() { S.photo = null; $('#photo').value = ''; $('#photo-box').hidden = true; $('#photo-prev').innerHTML = ''; }
  $('#photo-clear').onclick = clearPhoto;
  function readData(file) {
    return new Promise(function (ok, ng) { var r = new FileReader(); r.onload = function () { ok(String(r.result).split(',')[1]); }; r.onerror = ng; r.readAsDataURL(file); });
  }
  /** 長い辺を2000pxに縮める。撮影場所などの付加情報もここで消える。 */
  async function shrink(file) {
    if (file.type === 'application/pdf') {
      if (file.size > 9 * 1048576) throw { code: 'INPUT', message: 'PDFは9MB以下にしてください。' };
      return { mime: file.type, data: await readData(file), name: file.name };
    }
    var bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (e) { throw { code: 'INPUT', message: 'この写真は開けませんでした。JPEGかPNGで保存し直してください。' }; }
    var k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
    return { mime: 'image/jpeg', data: c.toDataURL('image/jpeg', 0.85).split(',')[1], name: file.name };
  }
  $('#photo').onchange = function (e) {
    var file = e.target.files[0]; if (!file) return;
    busy(null, '', async function () {
      S.photo = await shrink(file);
      $('#photo-prev').innerHTML = S.photo.mime === 'application/pdf' ? '<p>' + esc(file.name) + '</p>' : '<img alt="選んだ写真" src="data:image/jpeg;base64,' + S.photo.data + '">';
      $('#photo-box').hidden = false;
    });
  };
  var UNSURE = { amount: 'amount', date: 'date', address: 'address', area: 'area', title: 'title', kind: 'kind' };
  function useDraft(r, photo) {
    fill(r.draft);
    r.unsure.forEach(function (n) { if (UNSURE[n] && F[UNSURE[n]].closest) F[UNSURE[n]].closest('label').classList.add('unsure'); });
    $('#ai-note').textContent = 'AIが読み取った内容です。元の書類と見比べ、違うところを直してから登録してください。'; $('#ai-note').hidden = false;
    S.val = null; showHow();
    S.fromNotice = !!photo && r.draft.amount && (r.draft.kind === 'land' || r.draft.kind === 'building');
    if (S.fromNotice && r.draft.kind === 'land') $('#ai-note').textContent += '土地の金額は固定資産税評価額のままです。「評価額を自動で試算する」で相続税の評価額に直してください。';
    form.scrollIntoView({ block: 'start' }); tellModel(r);
  }
  $('#photo-read').onclick = function (e) {
    busy(e.currentTarget, '読み取っています', async function () { useDraft(await api('extractPhoto', { ai: ai('extract'), photo: { mime: S.photo.mime, data: S.photo.data } }), true); });
  };

  /* ---- 声：間が空いても聞き続ける ---- */
  var mic = (function () {
    var R = window.SpeechRecognition || window.webkitSpeechRecognition, box = $('#mic'), out = $('#mic-text');
    var rec = null, want = false, fixed = '', interim = '', fails = 0, timer = null, after = null, state = 'off';
    // Androidでは続けて聞く設定だと同じ言葉が重なるため、1文ずつ聞いて自動でつなぐ
    var android = /Android/i.test(navigator.userAgent);
    function draw(s, msg) {
      state = s;
      box.classList.toggle('on', s === 'on');
      $('[data-mic=start]', box).hidden = s === 'on';
      $('[data-mic=start]', box).textContent = s === 'paused' ? '続きを話す' : '話し始める';
      $('[data-mic=pause]', box).hidden = s !== 'on';
      $('[data-mic=done]', box).hidden = s === 'off';
      $('.mic-state', box).textContent = msg;
    }
    function show() { out.value = fixed + interim; out.scrollTop = out.scrollHeight; }
    function listen() {
      if (!want || rec) return;
      var r = rec = new R();
      r.lang = 'ja-JP'; r.interimResults = true; r.continuous = !android;
      r.onresult = function (e) {
        fails = 0; interim = '';
        for (var i = e.resultIndex; i < e.results.length; i++) {
          if (e.results[i].isFinal) fixed += e.results[i][0].transcript; else interim += e.results[i][0].transcript;
        }
        show();
      };
      r.onerror = function (e) {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed' || e.error === 'audio-capture') {
          want = false; draw('off', 'マイクを使えません。ブラウザの設定でマイクを許可してください。');
        } else if (e.error === 'network' && ++fails > 5) {
          want = false; draw('paused', '通信が切れました。電波を確かめて「続きを話す」を押してください。');
        }   // no-speech（無音）と aborted は、onend で聞き直す
      };
      r.onend = function () {
        rec = null;
        if (interim) { fixed += interim; interim = ''; show(); }   // 確定前に切れた言葉も残す
        if (want) timer = setTimeout(listen, fails ? 1200 : 200);
        else if (after) { var f = after; after = null; f(); }
      };
      try { r.start(); } catch (x) { rec = null; timer = setTimeout(listen, 500); }
    }
    function halt(then) { want = false; clearTimeout(timer); after = then || null; if (rec) rec.stop(); else if (after) { after(); after = null; } }
    box.addEventListener('click', function (e) {
      var a = (e.target.closest('[data-mic]') || { dataset: {} }).dataset.mic;
      if (a === 'start') {
        fixed = out.value; if (fixed && !/[。、\s]$/.test(fixed)) fixed += '、';
        interim = ''; fails = 0; want = true; draw('on', '聞いています'); listen();
      }
      if (a === 'pause') { halt(); draw('paused', '一時停止中'); }
      if (a === 'done') halt(function () { draw('off', '確定しました。文章は直せます'); });
    });
    out.addEventListener('input', function () { fixed = out.value; interim = ''; });
    document.addEventListener('visibilitychange', function () { if (document.hidden && state === 'on') { halt(); draw('paused', '画面を離れたので一時停止しました'); } });
    if (!R) { $('[data-mic=start]', box).disabled = true; $('.mic-state', box).textContent = 'このブラウザは音声入力に対応していません。キーボードのマイクを使うか、ChromeかSafariで開いてください。'; }
    return { stop: function () { if (state !== 'off') { halt(); draw('off', ''); } } };
  })();
  $('#mic-read').onclick = function (e) {
    mic.stop();
    busy(e.currentTarget, '分けています', async function () {
      if (!$('#mic-text').value.trim()) throw { code: 'INPUT', message: '先に話すか、文章を入れてください。' };
      useDraft(await api('extractText', { ai: ai('extract'), text: $('#mic-text').value }));
    });
  };
  $('#mic-memo').onclick = function () { mic.stop(); F.memo.value = (F.memo.value ? F.memo.value + '\n' : '') + $('#mic-text').value; form.scrollIntoView({ block: 'start' }); };

  /* ================================================================ */
  /* 読み上げ                                                          */
  /* ================================================================ */
  function renderVoice() {
    $('#v-item').innerHTML = '<option value="">登録した項目を入れる</option>' + S.mine.map(function (i) { return '<option value="' + esc(i.id) + '">' + esc(i.title) + '</option>'; }).join('');
  }
  $('#v-summary').onclick = function () {
    var s = summary(); if (!s) return toast('先に「家族構成と日付」を入れてください', true);
    $('#v-text').value = s.相続の名前 + 'の見通しです。法定相続人は' + s.法定相続人の数 + '人、課税価格は' + s.課税価格 + '、基礎控除は' + s.基礎控除 + 'です。家族全員で納める相続税の目安は、' + s.家族全員で納める目安 + 'です。' +
      (s.期限.length ? '\n主な期限は、' + s.期限.join('、') + 'です。' : '') + '\nこの金額は概算です。申告の前に、税理士か税務署に確認してください。';
  };
  $('#v-item').onchange = function (e) {
    var i = find(e.target.value); if (!i) return;
    $('#v-text').value = i.title + '。' + (i.date ? jdate(i.date) + '。' : '') + (i.amount ? '金額は' + man(i.amount) + '。' : '') + (i.memo ? '\n' + i.memo : '');
  };
  $('#v-script').onclick = function (e) {
    busy(e.currentTarget, '書き直しています', async function () { var r = await api('narrate', { ai: ai('narrate'), text: $('#v-text').value }); $('#v-text').value = r.text; tellModel(r); });
  };
  function chunks(t) {
    var out = [], b = '';
    (t.match(/[^。！？!?\n]*[。！？!?\n]?/g) || []).forEach(function (s) {
      while (s.length > 600) { if (b) { out.push(b); b = ''; } out.push(s.slice(0, 600)); s = s.slice(600); }
      if ((b + s).length > 600) { out.push(b); b = ''; }
      b += s;
    });
    if (b.trim()) out.push(b);
    return out.filter(function (x) { return x.trim(); });
  }
  /** WAVでも生のPCMでも受け取り、音の部分だけを取り出す */
  function pcm(r) {
    var s = atob(r.data), u = new Uint8Array(s.length), rate = Number((/rate=(\d+)/.exec(r.mime) || [])[1]) || 24000;
    for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    if (s.slice(0, 4) !== 'RIFF') return { rate: rate, bytes: u };
    var v = new DataView(u.buffer), p = 12;
    while (p + 8 <= u.length) {
      var id = s.substr(p, 4), n = v.getUint32(p + 4, true);
      if (id === 'fmt ') rate = v.getUint32(p + 12, true);
      if (id === 'data') return { rate: rate, bytes: u.subarray(p + 8, Math.min(u.length, p + 8 + n)) };
      p += 8 + n + n % 2;
    }
    throw { code: 'INPUT', message: '音声を読めませんでした。もう一度お試しください。' };
  }
  function wav(parts) {
    var rate = parts[0].rate, gap = new Uint8Array(Math.round(rate * 0.25) * 2), list = [], n = 0;
    parts.forEach(function (p, i) { if (i) list.push(gap); list.push(p.bytes); });
    list.forEach(function (x) { n += x.length; });
    var b = new Uint8Array(44 + n), v = new DataView(b.buffer), w = function (o, s) { for (var i = 0; i < s.length; i++) b[o + i] = s.charCodeAt(i); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n, true);
    var o = 44; list.forEach(function (x) { b.set(x, o); o += x.length; });
    return b;
  }
  $('#v-make').onclick = function (e) {
    var b = e.currentTarget;
    busy(b, '音声を作っています', async function () {
      var text = $('#v-text').value, l = chunks(text), got = [];
      if (!l.length) throw { code: 'INPUT', message: '読み上げる文章を入れてください。' };
      for (var i = 0; i < l.length; i++) {
        b.textContent = '音声を作っています（' + (i + 1) + '/' + l.length + '）';
        var r = await api('tts', { text: l[i], voice: $('#v-voice').value, style: $('#v-style').value });
        if (!r.empty) got.push(pcm(r));
      }
      if (!got.length) throw { code: 'INPUT', message: '読み上げる本文がありません。' };
      if (S.wav) URL.revokeObjectURL(S.wav.url);
      var w = wav(got);
      S.wav = { bytes: w, url: URL.createObjectURL(new Blob([w], { type: 'audio/wav' })), text: text, itemId: $('#v-item').value };
      $('#v-audio').src = S.wav.url; $('#v-dl').href = S.wav.url; $('#v-out').hidden = false;
      $('#v-audio').play().catch(function () { });
    });
  };
  $('#v-drive').onclick = function (e) {
    busy(e.currentTarget, '保存しています', async function () {
      if (S.wav.bytes.length > 9 * 1048576) throw { code: 'INPUT', message: '長すぎてDriveに残せません。「音声を保存する」で端末に保存してください。' };
      var i = find(S.wav.itemId), s = '', u = S.wav.bytes;
      for (var n = 0; n < u.length; n += 32768) s += String.fromCharCode.apply(null, u.subarray(n, n + 32768));
      var r = await api('saveAudio', { itemId: i ? i.id : '', title: i ? i.title : '読み上げ ' + jdate(today()), text: S.wav.text, data: btoa(s) });
      replace(r.item); toast(i ? '「' + i.title + '」に音声を付けました' : '音声つきのメモとして、非公開で残しました');
    });
  };
  $('#v-device').onclick = function (e) {
    if (!window.speechSynthesis) return toast('この端末では使えません', true);
    if (speechSynthesis.speaking) { speechSynthesis.cancel(); e.currentTarget.textContent = '端末の声で聞く'; return; }
    var b = e.currentTarget, u = new SpeechSynthesisUtterance($('#v-text').value);
    if (!u.text.trim()) return toast('読み上げる文章を入れてください', true);
    u.lang = 'ja-JP'; u.rate = 0.95; u.onend = u.onerror = function () { b.textContent = '端末の声で聞く'; };
    speechSynthesis.speak(u); b.textContent = '止める';
  };

  /* ================================================================ */
  /* 設定                                                              */
  /* ================================================================ */
  function renderSettings() {
    $('#my-code').textContent = S.me.code;
    $('#my-mail').textContent = 'メールアドレス：' + S.me.email;
    $('#f-nick').elements.nick.value = S.me.nick;
    $('#version').textContent = C.APP_NAME + ' ' + C.APP_VERSION;
    $('#admin').hidden = !S.me.isAdmin;
    $('#contacts').innerHTML = S.me.contacts.map(function (c) { return '<li><span>' + esc(c.nick) + '</span><button type="button" class="plain" data-uncontact="' + esc(c.id) + '">外す</button></li>'; }).join('');
  }
  $('#code-copy').onclick = function () { A.copy(S.me.code); };
  $('#code-line').onclick = function () {
    window.open('https://line.me/R/msg/text/?' + encodeURIComponent('「' + C.APP_NAME + '」の私の会員コードは ' + S.me.code + ' です。設定の「共有する相手」に入れてください。\n' + new URL('index.html?openExternalBrowser=1', location.href).href), '_blank', 'noopener');
  };
  $('#f-contact').onsubmit = function (e) {
    e.preventDefault();
    busy($('button', e.target), '追加中', async function () { S.me = (await api('contactAdd', { code: e.target.elements.code.value })).me; e.target.reset(); renderSettings(); toast('追加しました'); });
  };
  $('#contacts').onclick = function (e) {
    var b = e.target.closest('[data-uncontact]'); if (!b || !confirm('この相手を外します。見せていた項目も、この相手には見えなくなります。')) return;
    busy(b, '外しています', async function () { S.me = (await api('contactRemove', { id: b.dataset.uncontact })).me; await reload(); renderSettings(); });
  };
  $('#f-nick').onsubmit = function (e) {
    e.preventDefault();
    busy($('button', e.target), '変更中', async function () { S.me = (await api('updateProfile', { nick: e.target.elements.nick.value })).me; renderSettings(); toast('変更しました'); });
  };
  $('#f-pw').onsubmit = function (e) {
    e.preventDefault(); var f = e.target.elements;
    busy($('button.primary', e.target), '変更しています', async function () {
      if (f.p1.value !== f.p2.value) throw { code: 'INPUT', message: '新しいパスワードが2つとも同じではありません。' };
      var r = await api('changePassword', { currentPassword: f.cur.value, newPassword: f.p1.value });
      A.auth.set(r.token); e.target.reset(); toast('変更しました。ほかの端末はログアウトされます');
    }, $('.error', e.target));
  };
  $('#logout').onclick = async function () { try { await api('logout'); } catch (e) { } A.auth.clear(); location.href = 'index.html'; };
  $('#f-bye').onsubmit = function (e) {
    e.preventDefault();
    if (!confirm('登録した内容をすべて消して退会します。元には戻せません。')) return;
    busy($('.danger', e.target), '消しています', async function () { await api('deleteAccount', { password: e.target.elements.pw.value }); A.auth.clear(); location.href = 'index.html'; }, $('.error', e.target));
  };

  /* ---- 管理 ---- */
  function when(n) { return n ? new Date(n).toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' }) : 'なし'; }
  async function loadAdmin() {
    var r = await Promise.all([api('adminUsers'), api('adminLogs')]), u = r[0], l = r[1];
    $('#admin-body').innerHTML = '<p>APIキー：' + l.keys.map(function (k) { return '第' + k.slot + '優先 ' + (k.set ? esc(k.key) : '未設定'); }).join('、') + '。今日あと' + l.mailLeft + '通メールを送れます。</p>' +
      '<p id="admin-temp" class="temp" hidden></p><h3>会員</h3><div class="scroll"><table><tr><th>名前</th><th>メール</th><th>状態</th><th>最後のログイン</th><th>操作</th></tr>' + u.map(function (x) {
        return '<tr><td>' + esc(x.nick) + '</td><td>' + esc(x.email) + '</td><td>' + (x.status === 'active' ? '利用中' : '停止中') + '</td><td>' + when(x.lastLogin) + '</td><td><button type="button" class="plain" data-adm="mail" data-uid="' + esc(x.id) + '">仮パスワードをメール</button><button type="button" class="plain" data-adm="screen" data-uid="' + esc(x.id) + '">画面に表示</button><button type="button" class="plain" data-adm="' + (x.status === 'active' ? 'suspended' : 'active') + '" data-uid="' + esc(x.id) + '">' + (x.status === 'active' ? '停止する' : '再開する') + '</button></td></tr>';
      }).join('') + '</table></div><h3>AIの利用記録（新しい順に100件）</h3><div class="scroll"><table><tr><th>日時</th><th>会員</th><th>用途</th><th>モデル</th><th>キー</th><th>結果</th></tr>' + l.logs.map(function (x) {
        return '<tr><td>' + when(x.at) + '</td><td>' + esc(x.nick) + '</td><td>' + esc(x.purpose) + '</td><td>' + esc(x.model) + '</td><td>' + (x.slot ? '第' + x.slot + '優先 ' : '検証用 ') + esc(x.key) + '</td><td>' + esc(x.result) + '</td></tr>';
      }).join('') + '</table></div>';
  }
  $('#admin').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    if (b.id === 'admin-load') return busy(b, '読み込んでいます', loadAdmin);
    if (b.id === 'temp-c') return A.copy($('#admin-temp code').textContent);
    var a = b.dataset.adm, id = b.dataset.uid; if (!a) return;
    if (a === 'suspended' && !confirm('この会員の利用を停止します。')) return;
    busy(b, '処理中', async function () {
      if (a === 'mail' || a === 'screen') {
        var r = await api('adminIssueTemp', { userId: id, delivery: a });
        if (r.tempPassword) { var p = $('#admin-temp'); p.hidden = false; p.innerHTML = '仮パスワード（24時間有効）<code>' + esc(r.tempPassword) + '</code><button type="button" id="temp-c">コピー</button>'; p.scrollIntoView({ block: 'center' }); }
        else toast('仮パスワードをメールで送りました');
      } else { await api('adminSetStatus', { userId: id, status: a }); await loadAdmin(); }
    });
  });

  /* ================================================================ */
  /* 開始                                                              */
  /* ================================================================ */
  async function reload() { var r = await api('listItems'); S.mine = r.mine; S.shared = r.shared; }

  async function openShared(token) {
    var box = $('#t-shared');
    try {
      var i = (await api('getShared', { token: token })).item;
      S.sharedView = i;
      box.innerHTML = '<h1>' + esc(i.ownerNick) + 'さんから共有された内容</h1><article class="row">' + body(i) + '</article>' + (i.video ? '<div class="film" style="margin-top:1.4rem">' + film(i.video, i.title) + '</div>' : '') +
        '<p style="margin-top:.8rem">' + earthLink(i.address) + '</p><p class="fine">このサイトは情報を整理する道具です。税務代理や法的な助言は行いません。</p><div class="actions"><button type="button" id="leave" class="primary">' + (S.me ? '自分の画面へ' : 'ログイン・会員登録') + '</button></div>';
    } catch (e) {
      box.innerHTML = '<h1>この内容は、まだ見られません</h1><p>' + esc(e.message) + '</p><div class="actions"><button type="button" id="leave" class="primary">' + (S.me ? '自分の画面へ' : 'ログインする') + '</button></div>';
      if (!S.me && e.code === 'LOGIN_REQUIRED') { A.session.set('next', token); A.local.set('next', token); }
    }
    box.hidden = false; $('#case-bar').hidden = true;
    $('#leave').onclick = function () { S.sharedView = null; if (S.me) { history.replaceState(null, '', 'app.html'); start(); } else location.href = 'index.html'; };
  }
  function start() { $('#tabs').hidden = false; go('home'); if (A.session.get('first')) { A.session.del('first'); A.openDialog('d-guide'); } }

  (async function () {
    A.eyes(document);
    var share = (/^#share=([a-f0-9]{40})$/.exec(location.hash) || [])[1];
    try {
      if (A.auth.get()) {
        var r = await Promise.all([api('me'), api('listItems')]);
        S.me = r[0].me; S.mine = r[1].mine; S.shared = r[1].shared;
      }
    } catch (e) {
      if (e.code === 'MUST_CHANGE') return location.replace('index.html');
      if (e.code === 'AUTH') A.auth.clear();
      else { $('#loading').textContent = e.message || '読み込めませんでした。'; return; }
    }
    if (!S.me && !share) return location.replace('index.html');
    $('#loading').hidden = true;
    if (S.me) {
      S.caseId = A.local.get('souzoku-mitooshi.case') || '';
      $('#top-actions').hidden = false; renderAi();
      share = share || A.session.get('next') || A.local.get('next');
      A.session.del('next'); A.local.del('next');
    }
    if (share) return openShared(share);
    start();
  })();
  window.addEventListener('hashchange', function () { if (/^#share=/.test(location.hash)) location.reload(); });
})();
