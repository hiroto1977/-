/**
 * アプリの中身の索引の実物 (2026-12-08)。全画面の名前・英語の名前・説明・置き場所と、画面の中の面・
 * 中に在る物の名前から組む。コンシェルジュ (`ChatbotWidget`) と検査が同じ 1 つを読む ——
 * 組み立てを 2 か所に書くと、片方だけが新しい画面を知らない形になる。
 */

import { SERVICES } from './services';
import { AREA_EMOJI, AREA_LABEL, areaOf } from './data/businessArea';
import { SCREEN_KEYWORDS, SCREEN_VIEWS } from './data/screenViews';
import { STUDIO_TEMPLATES } from './data/docStudioData';
import type { KnowledgeEntry } from './data/appKnowledge';

export const APP_KNOWLEDGE: readonly KnowledgeEntry[] = SERVICES.map((s) => {
  const area = areaOf(s.id).area;
  return {
    id: s.id,
    label: s.label,
    english: s.english,
    description: s.description,
    areaLabel: `${AREA_EMOJI[area]} ${AREA_LABEL[area]}`,
    views: SCREEN_VIEWS[s.id] ?? [],
    // 書類スタジオは書式の名前と探し方の語 (「給与明細」「見積書」) を、その画面の中に在る物として持つ。
    keywords: s.id === 'docstudio'
      ? STUDIO_TEMPLATES.flatMap((t) => [t.label, ...(t.kw ?? [])])
      : (SCREEN_KEYWORDS[s.id] ?? []),
  };
});
