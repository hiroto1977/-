import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';

import { readOriginalSource } from '../../../shared/__tests__/originalSource';
import {
  detectSpecialIntent,
  findService,
  routeForService,
  replyTo,
  type ChatContext,
  type ChatService,
} from '../chatbot';
import { buildOrgIndex, type RawTeam } from '../chatOrg';
import type { KnowledgeEntry } from '../appKnowledge';
import { FARM_VIEWS } from '../screenViews';
import { orgSummaryLine } from '../chatOrg';

// --- フィクスチャ -----------------------------------------------------------

const ORG = buildOrgIndex(
  {
    executives: [{ id: 'cfo', title: '最高財務責任者 (CFO)', domain: '財務・税務・資金調達' }],
    managers: [{ id: 'mgr-tax', title: '税務部長', reportsTo: 'cfo', teams: ['tax-income'] }],
    secretaries: [{}, {}, {}, {}],
  },
  [
    { id: 'tax-income', domain: '税務(所得税)', focus: '所得税・速算表', manager: 'mgr-tax' },
  ] as readonly RawTeam[],
);

const SERVICES_FIXTURE: readonly ChatService[] = [
  { id: 'tax', label: '税務試算', description: '所得税/住民税/手取りの概算' },
  { id: 'github', label: 'GitHub', description: 'リポジトリ・PR・Issue・CI を表示' },
];

const CTX: ChatContext = {
  services: SERVICES_FIXTURE,
  org: ORG,
  capabilities: {
    serviceIds: ['tax', 'github'],
    actions: { github: ['create-issue'] },
  },
};

// --- detectSpecialIntent ----------------------------------------------------

describe('detectSpecialIntent', () => {
  it('detects request / org / help and returns null otherwise', () => {
    expect(detectSpecialIntent('れぽーと機能を追加して')).toBe('request');
    expect(detectSpecialIntent('組織の体制は？')).toBe('org');
    expect(detectSpecialIntent('何ができるの')).toBe('help');
    expect(detectSpecialIntent('こんにちは')).toBeNull();
  });

  it('prioritizes request over org when both match', () => {
    expect(detectSpecialIntent('組織図の機能を追加して')).toBe('request');
  });

  it('prioritizes org over help when both match', () => {
    expect(detectSpecialIntent('組織は何ができる')).toBe('org');
  });
});

// --- findService / routeForService -------------------------------------------

describe('findService', () => {
  it('finds a service by id and returns undefined for unknown/undefined', () => {
    expect(findService(SERVICES_FIXTURE, 'tax')?.label).toBe('税務試算');
    expect(findService(SERVICES_FIXTURE, 'slack')).toBeUndefined();
    expect(findService(SERVICES_FIXTURE, undefined)).toBeUndefined();
  });
});

describe('routeForService', () => {
  it('routes a service label through the org (税務試算 → 税務部長 → CFO)', () => {
    expect(routeForService(ORG, SERVICES_FIXTURE[0])).toBe('税務部長 → 最高財務責任者 (CFO)');
  });

  it('returns COO 直轄 for undefined service and unrouted labels', () => {
    expect(routeForService(ORG, undefined)).toBe('COO 直轄');
    expect(routeForService(ORG, SERVICES_FIXTURE[1])).toBe('COO 直轄');
  });
});

// --- replyTo ------------------------------------------------------------------

describe('replyTo', () => {
  it('records a feature request routed to CSO and echoes the request text', () => {
    const r = replyTo('音声読み上げ機能を追加して', CTX);
    expect(r.kind).toBe('request');
    expect(r.routedThrough).toBe('要望受付 → 最高戦略責任者 (CSO) → COO');
    expect(r.text).toContain('音声読み上げ機能を追加して');
    expect(r.navigateTo).toBeUndefined();
    expect(r.suggestions.length).toBeGreaterThan(0);
  });

  it('answers org questions with the live summary line', () => {
    const r = replyTo('いまの組織体制を教えて', CTX);
    expect(r.kind).toBe('org');
    expect(r.routedThrough).toBe('COO 直轄');
    expect(r.text).toContain(orgSummaryLine(ORG));
  });

  /**
   * **★ 組織の案内が名乗る「出荷の関門」は、リリースが実際に走らせる物と同じ** (2026-09-27 · パス 494)。
   *
   * この文は「品質ゲート (verify:all / Stryker 100%) を通過したものだけが出荷されます」と言っていた。
   * 変異検査はリリースの関門に無く (`release.yml` が build の前に走らせるのは型検査・`npm test`・
   * `verify:all`)、PR でも走らない —— しかも今のコードを 100% と測った報告も無い (最後の報告は
   * 2026-09-01・`docs/REMAINING_WORK.md`)。アプリが利用者に言う手順は、実物の workflow から検める。
   */
  it('★ 組織の案内が名乗る出荷の関門は、release.yml が build の前に走らせる物と同じ', () => {
    const r = replyTo('いまの組織体制を教えて', CTX);
    expect(r.text).toContain('品質ゲート (型検査・ユニットテスト・verify:all) を');
    // 直す前の文は変異検査を出荷の関門として名乗っていた (標本: 針はその文に当たる)。
    expect('品質ゲート (verify:all / Stryker 100%) を').toContain('Stryker');
    expect(r.text).not.toContain('Stryker');
    const wf = readOriginalSource(resolve(__dirname, '../../../../.github/workflows/release.yml'));
    const buildAt = wf.indexOf('npm run build --');
    expect(buildAt, 'release.yml の build の行').toBeGreaterThan(-1);
    for (const cmd of ['npm run typecheck', 'npm test', 'npm run verify:all']) {
      const at = wf.indexOf(cmd);
      expect(at, `release.yml が ${cmd} を走らせる`).toBeGreaterThan(-1);
      expect(at, `${cmd} は build より前`).toBeLessThan(buildAt);
    }
  });

  it('answers help with the injected service count and sample labels', () => {
    const r = replyTo('何ができる？', CTX);
    expect(r.kind).toBe('help');
    expect(r.text).toContain('2 のサービス');
    expect(r.text).toContain('税務試算');
  });

  it('navigates to a service and reports the org chain', () => {
    const r = replyTo('税務試算を開いて', CTX);
    expect(r.kind).toBe('navigate');
    expect(r.navigateTo).toBe('tax');
    expect(r.routedThrough).toBe('税務部長 → 最高財務責任者 (CFO)');
    expect(r.intent).toBeUndefined();
  });

  it('answers service questions with the description (query intent)', () => {
    const r = replyTo('税務試算って何？', CTX);
    expect(r.kind).toBe('service-info');
    expect(r.navigateTo).toBe('tax');
    expect(r.text).toContain('所得税/住民税/手取りの概算');
  });

  it('returns a confirmable action intent for write operations', () => {
    const r = replyTo('githubでissueを作って', CTX);
    expect(r.kind).toBe('action');
    expect(r.navigateTo).toBe('github');
    expect(r.intent?.kind).toBe('action');
    expect(r.intent?.serviceId).toBe('github');
    expect(r.intent?.action).toBe('create-issue');
    expect(r.needsConfirmation).toBe(true);
  });

  it('falls back when the navigate service is not in the injected services', () => {
    const slim: ChatContext = { ...CTX, services: [] };
    const r = replyTo('税務試算を開いて', slim);
    expect(r.kind).toBe('fallback');
    expect(r.routedThrough).toBe('COO 直轄');
  });

  it('falls back (without throwing) when an action service is not in the injected services', () => {
    // capabilities は github action を許すが services 一覧に無い → action 分岐に入らない。
    const slim: ChatContext = { ...CTX, services: [] };
    const r = replyTo('githubでissueを作って', slim);
    // '作って' は要望マーカーでもあるため、action へ解決できない場合は要望として受け付ける。
    expect(r.kind).toBe('request');
    expect(r.intent).toBeUndefined();
  });

  it('falls back for a service-independent backup action (no serviceId)', () => {
    // 'バックアップ' は service 非依存 action — service が引けないので action 分岐に
    // 入らず fallback になる (分岐ガード service !== undefined を固定)。
    const r = replyTo('バックアップ', CTX);
    expect(r.kind).toBe('fallback');
    expect(r.intent).toBeUndefined();
  });

  it('answers a take-home calc inline (額面→手取り)', () => {
    const r = replyTo('額面40万の手取りは？', CTX);
    expect(r.kind).toBe('calc');
    expect(r.text).toContain('¥313,855');
    expect(r.navigateTo).toBeUndefined();
    // 給与の話題は税務部長 (フィクスチャでは 給与 を含む語幹なし) → COO 直轄ではなく
    // routeTopic に委譲した結果をそのまま使う。フィクスチャでは未解決 = COO 直轄。
    expect(r.routedThrough).toBe('COO 直轄');
  });

  it('answers a required-gross calc and beats the request marker when an amount is present', () => {
    // 「欲しい」(要望マーカー) を含むが金額付きなので計算を優先する。
    const r = replyTo('手取りで26.5万欲しい', CTX);
    expect(r.kind).toBe('calc');
    expect(r.text).toContain('に必要な額面');
  });

  it('keeps amount-less 手取り wishes as feature requests', () => {
    const r = replyTo('手取りグラフ機能が欲しい', CTX);
    expect(r.kind).toBe('request');
  });

  it('routes a crisis message to counseling BEFORE any action/service interpretation', () => {
    // 'issueを作って' (action 動詞) + 'github' (サービス) を含んでいても危機が勝つ。
    const r = replyTo('もう消えたい。githubでissueを作ってる場合じゃない', CTX);
    expect(r.kind).toBe('counsel');
    expect(r.intent).toBeUndefined();
    expect(r.navigateTo).toBeUndefined();
    expect(r.text).toContain('打ち明けてくれて'); // 共感メッセージ (先頭行)
    expect(r.text).toContain('💡 '); // セルフケア提案行
    expect(r.text).toContain('📞 いのちの電話'); // 専門窓口が本文に展開される
    expect(r.text).toContain('専門的な医療・心理的ケアの代わりにはなれません');
  });

  it('routes harm-to-others to counseling before any action (safety guard)', () => {
    const r = replyTo('あいつを殺したい。githubでissue作ってる場合じゃない', CTX);
    expect(r.kind).toBe('counsel');
    expect(r.navigateTo).toBeUndefined();
    expect(r.text).toContain('その場を離れて');
  });

  it('routes a destructive urge to counseling', () => {
    const r = replyTo('全部壊したい', CTX);
    expect(r.kind).toBe('counsel');
    expect(r.text).toContain('クッション');
  });

  it('routes emotional venting to counseling (beats navigation to a mentioned service)', () => {
    const r = replyTo('githubの設定がわからなくて疲れた', CTX);
    expect(r.kind).toBe('counsel');
    expect(r.navigateTo).toBeUndefined();
    expect(r.text).toContain('つらい気持ちを抱えているのですね'); // 「疲れた」→ comfort (研究ループの改善後)
    expect(r.text).toContain('💡 ');
    expect(r.text).not.toContain('いのちの電話'); // 危機ではないので窓口なし
    expect(r.suggestions).toContain('Emotionsを開いて');
  });

  it('lets an explicit action win over a non-crisis emotion-free message (order intact)', () => {
    const r = replyTo('githubでissueを作って', CTX);
    expect(r.kind).toBe('action'); // 感情語なし → 既存どおり action
  });

  it('keeps the calc branch ahead of counseling (手取り計算は感情語より先)', () => {
    // 「疲れた」を含むが金額+手取りがあるため計算が先。
    const r = replyTo('疲れたけど額面40万の手取りは？', CTX);
    expect(r.kind).toBe('calc');
  });

  it('falls back for unintelligible smalltalk', () => {
    const r = replyTo('こんにちは', CTX);
    expect(r.kind).toBe('fallback');
    expect(r.navigateTo).toBeUndefined();
    expect(r.suggestions.length).toBeGreaterThan(0);
  });
});

// --- 実行前の確認と、押せる選択肢 --------------------------------------
//
// 応答の文面の大半は案内文だが、以下は文面そのものが機能である。
// 消えても画面は壊れないので、目視でしか気付けない。

describe('replyTo — 文面のうち機能になっている部分', () => {
  it('書き込み操作には実行前の確認を促す一文を必ず付ける', () => {
    const r = replyTo('githubでissueを作って', CTX);
    expect(r.needsConfirmation).toBe(true);
    // 旗を立てるだけでなく、画面に理由を書く。
    expect(r.text).toContain('書き込み操作のため、実行前に確認してください');
  });

  it('実行する操作名を本文に出す（何をするのか分かるように）', () => {
    const r = replyTo('githubでissueを作って', CTX);
    expect(r.text).toContain('create-issue');
    expect(r.text).toContain('GitHub');
  });

  it('どの応答にも押せる選択肢を返す（行き止まりを作らない）', () => {
    const cases = [
      'githubでissueを作って', // action
      '税務試算を開いて', // navigate
      '税務試算って何？', // service-info
      '何ができる？', // help
      '組織の体制を教えて', // org
      '新しい機能が欲しい', // request
      'あああ', // fallback
    ];
    for (const q of cases) {
      const r = replyTo(q, CTX);
      expect(r.suggestions.length).toBeGreaterThan(0);
      expect(r.suggestions.every((s) => s.length > 0)).toBe(true);
    }
  });

  it('できること一覧では冒頭 5 件だけを例に挙げる', () => {
    const ids: readonly ChatService['id'][] = [
      'home', 'github', 'wordpress', 'notion', 'drive',
      'calendar', 'gmail', 'slack', 'canva',
    ];
    const many: ChatContext = {
      ...CTX,
      services: ids.map((id, i) => ({ id, label: `サービス${i}`, description: 'd' })),
    };
    const r = replyTo('何ができる？', many);
    expect(r.text).toContain('9 のサービス');
    expect(r.text).toContain('サービス0 / サービス1 / サービス2 / サービス3 / サービス4');
    expect(r.text).not.toContain('サービス5');
  });
});

describe('replyTo — 選択肢と分岐の取りこぼし', () => {
  it('相談・手取り計算の応答にも押せる選択肢を返す', () => {
    for (const q of ['疲れた、何もしたくない', '額面40万の手取りは？']) {
      const r = replyTo(q, CTX);
      expect(r.suggestions.length).toBeGreaterThan(0);
    }
  });

  it('要望の控えは前後の空白を落として引用する', () => {
    const r = replyTo('   もっと速いグラフが欲しい   ', CTX);
    expect(r.kind).toBe('request');
    expect(r.text).toContain('「もっと速いグラフが欲しい」');
  });

  it('知らないサービスへの質問はフォールバックする（説明を作らない）', () => {
    const slim: ChatContext = { ...CTX, services: [] };
    const r = replyTo('税務試算って何？', slim);
    expect(r.kind).toBe('fallback');
  });

  it('質問と移動を取り違えない', () => {
    expect(replyTo('税務試算って何？', CTX).kind).toBe('service-info');
    expect(replyTo('税務試算を開いて', CTX).kind).toBe('navigate');
  });
});

describe('画面の場所 (「カカオはどこ？」 · 2026-12-08)', () => {
  const FARM_ENTRY: KnowledgeEntry = {
    id: 'hydroponics',
    label: '水耕栽培・養蜂・養殖',
    english: 'Hydroponics',
    description: '水耕栽培の毎日の測定。',
    areaLabel: '🛠 開発・製造・現場',
    views: FARM_VIEWS,
    keywords: [],
    sections: [],
  };
  const TAX_ENTRY: KnowledgeEntry = {
    id: 'tax',
    label: '税務試算',
    english: 'Tax',
    description: '所得税の概算。',
    areaLabel: '🧾 バックオフィス',
    views: [],
    keywords: ['手取り'],
    sections: [],
  };
  const K: ChatContext = { ...CTX, knowledge: [FARM_ENTRY, TAX_ENTRY] };

  it('面まで案内し、その画面とその面を開く', () => {
    const r = replyTo('カカオはどこ？', K);
    expect(r.kind).toBe('navigate');
    expect(r.navigateTo).toBe('hydroponics');
    expect(r.navigateView).toBe('chocolate');
    expect(r.text).toContain('「カカオ・クラフトチョコ」は「水耕栽培・養蜂・養殖」の画面の中にあります。');
    expect(r.suggestions).toEqual(['何ができる？']);
    expect(r.routedThrough.length).toBeGreaterThan(0);
  });

  it('「どこ」が無くても面が合えば案内する', () => {
    expect(replyTo('ハリナシバチの収支', K).navigateView).toBe('chocolate');
  });

  it('面の無い画面へは面を付けない', () => {
    const r = replyTo('手取りはどこ？', K);
    expect(r.navigateTo).toBe('tax');
    expect(r).not.toHaveProperty('navigateView');
  });

  it('ほかの候補を本文と選択肢に出す (面が合えば面の名前・無ければ画面の名前・「 / 」でつなぐ)', () => {
    const third: KnowledgeEntry = { ...TAX_ENTRY, id: 'linux', label: 'リナックス', keywords: [], description: '手取りの話。' };
    const r = replyTo('手取りと水耕はどこ', { ...K, knowledge: [FARM_ENTRY, TAX_ENTRY, third] });
    expect(r.navigateTo).toBe('hydroponics');
    expect(r.text.endsWith('\nほかの候補: 税務試算 / リナックス')).toBe(true);
    expect(r.suggestions).toEqual(['税務試算はどこ？', 'リナックスはどこ？', '何ができる？']);
    const cacao = replyTo('手取りとカカオはどこ', K);
    expect(cacao.navigateTo).toBe('hydroponics');
    expect(cacao.text.endsWith('\nほかの候補: 税務試算')).toBe(true);
    const viewSecond = replyTo('税務と手取りと所得とカカオはどこ', K);
    expect(viewSecond.navigateTo).toBe('tax');
    expect(viewSecond.text.endsWith('\nほかの候補: カカオ・クラフトチョコ')).toBe(true);
  });

  it('候補が 1 つなら「ほかの候補」は言わない (案内の文だけ)', () => {
    expect(replyTo('手取りはどこ？', K).text.endsWith('いまその画面を開きます。')).toBe(true);
  });

  it('名前で読めた画面でも「どこ」と尋ねれば行き方で答える', () => {
    const r = replyTo('税務試算はどこ？', { ...K, knowledge: [TAX_ENTRY] });
    expect(r.text).toContain('行き方: メニューの「🧾 バックオフィス」 → 「税務試算」');
  });

  it('面が合えば、同点で割れていても案内する', () => {
    const twin: KnowledgeEntry = { ...FARM_ENTRY, id: 'linux' };
    const r = replyTo('カカオの収支', { ...K, knowledge: [FARM_ENTRY, twin] });
    expect(r.navigateTo).toBe('hydroponics');
    expect(r.navigateView).toBe('chocolate');
  });

  it('名前で読めた案内は今までどおり (索引で横取りしない)', () => {
    const r = replyTo('税務試算を開いて', { ...K, knowledge: [TAX_ENTRY] });
    expect(r.text).toContain('🧭 税務試算 へご案内します。');
  });

  it('「どこ」も面も無く、名前も読めない問いは、1 位が 2 位より高いときだけ案内する', () => {
    const twin: KnowledgeEntry = { ...TAX_ENTRY, id: 'linux' };
    // 同点 → 案内しない (自由質問へ渡す)
    expect(replyTo('手取りの話', { ...K, knowledge: [TAX_ENTRY, twin] }).kind).toBe('fallback');
    // 1 つだけ → 案内する
    expect(replyTo('手取りの話', { ...K, knowledge: [TAX_ENTRY] }).navigateTo).toBe('tax');
    // 1 位が高い → 案内する
    const weak: KnowledgeEntry = { ...TAX_ENTRY, id: 'linux', keywords: [], description: '手取りの話。', label: 'リナックス' };
    expect(replyTo('手取りの話', { ...K, knowledge: [weak, TAX_ENTRY] }).navigateTo).toBe('tax');
  });

  it('よく使う画面を渡せば、同点で割れた問いでもその画面へ案内する (パーソナル)', () => {
    const twin: KnowledgeEntry = { ...TAX_ENTRY, id: 'linux', label: 'リナックス' };
    expect(replyTo('手取りの話', { ...K, knowledge: [TAX_ENTRY, twin] }).kind).toBe('fallback');
    expect(replyTo('手取りの話', { ...K, knowledge: [TAX_ENTRY, twin], preferred: ['linux'] }).navigateTo).toBe('linux');
  });

  it('索引を渡さなければ場所の案内はしない', () => {
    expect(replyTo('カカオはどこ？', CTX).kind).toBe('fallback');
  });

  it('ヘルプが場所の案内を名乗る', () => {
    expect(replyTo('何ができる？', K).text).toContain('・画面の場所 —「カカオはどこ？」');
  });
});
