/**
 * 相続みとおし帳 — 設定ファイル
 * このファイルは誰でも見られる場所に置かれます。
 * APIキー、管理者のメールアドレス、スプレッドシートIDは絶対に書かないでください（GASのスクリプトプロパティへ）。
 */
(function () {
  // 環境ごとの接続先。GASの「デプロイ」で出る、/exec で終わるURLを貼る
  var GAS_URLS = {
    production: 'https://script.google.com/macros/s/AKfycbzHSRvHnnZRk1v89K5luRt0QAe38U58COuoHvkmsh5GUW3pQjZk5xvhhGEIn3rXrUot/exec',
    staging: ''       // 試験用。使わなければ空のまま（production を使う）
  };
  // localhost で開いたときは staging、それ以外は production
  var env = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && GAS_URLS.staging ? 'staging' : 'production';

  window.APP_CONFIG = {
    APP_NAME: '相続みとおし帳',
    APP_VERSION: 'v1.1.0',
    ENV: env,
    GAS_WEB_APP_URL: GAS_URLS[env],

    /** モデル名はここだけ直せば切り替わる（GAS側の許可リスト ALLOWED_MODELS にも足すこと） */
    GEMINI_MODEL_VERSIONS: {
      helium: 'gemini-helium',
      neon: 'gemini-4-neon',
      carbon: 'gemini-4-carbon'
    },

    MODES: [
      { id: 'auto', name: '自動モード', note: 'ニーズに合わせて切り替え', engine: '', model: null },
      { id: 'daily', name: '日々の暮らしをサポート', note: '読み取りやメモに', engine: 'ヘリウム', model: 'helium', isNew: true },
      { id: 'analysis', name: '詳細な分析', note: '試算の解説をじっくり', engine: 'Neon', model: 'neon' },
      { id: 'complex', name: 'コードと複雑な作業', note: '管理者が許可した会員だけ', engine: 'Carbon', model: 'carbon', locked: true }
    ],
    DEFAULT_MODE: 'daily',

    /** 自動モードのとき、用途ごとに選ぶモデル */
    AUTO_MODE_MAP: { extract: 'helium', narrate: 'helium', explain: 'neon' },

    THINKING_LEVELS: [
      { id: 'low', name: '低', note: '高速かつ効率的' },
      { id: 'medium', name: '標準', note: 'バランスを取って詳しく' },
      { id: 'high', name: '高', note: '徹底的に詳しく' }
    ],
    DEFAULT_THINKING: 'low'
  };
})();
