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
    land: '金額は相続税評価額です。路線価 × 面積、または固定資産税評価額 × 倍率が目安になります。',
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
  var TABS = ['home', 'list', 'add', 'voice', 'settings'];
  function go(tab) {
    S.tab = tab;
    $('#t-shared').hidden = true;
    TABS.forEach(function (t) { $('#t-' + t).hidden = t !== tab; });
    $$('#tabs button').forEach(function (b) {
      if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    if (tab !== 'add') mic.stop(true);
    render();
    window.scrollTo(0, 0);
  }
  function render() {
    if (!S.me) return;
    if (S.tab === 'home') renderHome();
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

  function renderHome() {
    var c = cur(), items = caseItems(c), t = today();
    $('#case-select').innerHTML = S.me.cases.length
      ? S.me.cases.map(function (x) { return '<option value="' + esc(x.id) + '"' + (c && x.id === c.id ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('')
      : '<option>まだありません</option>';
    $('#case-new').hidden = !S.me.cases.length;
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
        }).join('') + '</div><p class="fine">期限は目安です。土日、祝日、年末年始に当たるときは、次の開庁日で表示しています（相続登記を除く）。当てはまらない手続きは「済んだ」にすると、お知らせが消えます。</p>';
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
      '<p class="fine">自分が登録した資産だけで計算しています。税率などは' + Tax.RULES.checked + 'に確認したものです。申告の前に税理士か税務署に確認してください。</p>';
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

  $('#case-select').onchange = function (e) { S.caseId = e.target.value; A.local.set('souzoku-mitooshi.case', S.caseId); renderHome(); };
  $('#t-home').addEventListener('click', function (e) {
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
  async function saveCases(cases) { S.me = (await api('saveCases', { cases: cases })).me; $('#d-case').close(); renderHome(); }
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
      (i.address ? '<p class="meta">' + esc(i.address) + '</p>' : '') + (i.memo ? '<p class="memo">' + esc(i.memo) + '</p>' : '') + '</div>' +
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
  F.amount.oninput = readAmount;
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
    S.editing = null; form.reset(); clearPhoto(); setKinds();
    $$('.unsure', form).forEach(function (x) { x.classList.remove('unsure'); });
    $('#ai-note').hidden = true; $('#ways').hidden = false; $('#kept-photo').hidden = true;
    $('#add-title').textContent = '登録する'; $('#form-title').textContent = '内容を確かめて登録';
    $('#item-save').textContent = '非公開で登録する'; $('#item-cancel').textContent = '入力を消す';
    $('#mic-text').value = ''; $('.error', form).textContent = '';
    renderForm();
  }
  function editItem(i) {
    resetForm(); go('add');
    S.editing = i; fill(i);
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
          video: estate || k === 'realestate' ? F.video.value : '', memo: F.memo.value, caseId: t === 'asset' ? F.caseId.value : '', done: t === 'event' && F.done.checked },
        photo: S.photo, removePhoto: !!($('#drop-photo') && $('#drop-photo').checked)
      });
      replace(r.item); resetForm(); S.scope = 'mine'; go('list');
      toast(old ? '変更を保存しました' : '非公開で登録しました');
    }, $('.error', form));
  };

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
  function useDraft(r) {
    fill(r.draft);
    r.unsure.forEach(function (n) { if (UNSURE[n] && F[UNSURE[n]].closest) F[UNSURE[n]].closest('label').classList.add('unsure'); });
    $('#ai-note').textContent = 'AIが読み取った内容です。元の書類と見比べ、違うところを直してから登録してください。'; $('#ai-note').hidden = false;
    form.scrollIntoView({ block: 'start' }); tellModel(r);
  }
  $('#photo-read').onclick = function (e) {
    busy(e.currentTarget, '読み取っています', async function () { useDraft(await api('extractPhoto', { ai: ai('extract'), photo: { mime: S.photo.mime, data: S.photo.data } })); });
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
    box.hidden = false;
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
