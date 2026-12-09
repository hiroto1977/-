/**
 * セキュリティ診断の項目 → それを直す設定の欄 (2026-12-09)。
 *
 * 診断は「設定の『業務記録の暗号化』で…」と**文で**行き先を言うだけで、利用者は設定画面を開いて
 * 長いページの中から欄を探す必要があった。直せる項目の隣に「その設定を開く」を置き、押せば設定画面へ移って
 * 該当の欄まで送る。**どの欄かはここ 1 か所が持つ** —— 診断の文と設定画面の欄の両方を書き写すと片方だけ古びる。
 *
 * 行き先の欄が無い項目 (マスターパスワード・自動ロック) はボタンを出さない —— どこへも送れない物に
 * ボタンを付けない。
 */

/** 設定画面の中の欄。値は `NavigationIntent.view` に入れる鍵。 */
export type SettingsPanelKey = 'record-encryption' | 'encrypted-copy';

/** 欄の鍵 → 設定画面でその欄を見つける CSS セレクタ (欄の部品が付けている印)。 */
export const SETTINGS_PANEL_SELECTOR: Readonly<Record<SettingsPanelKey, string>> = Object.freeze({
  'record-encryption': '[data-record-encryption]',
  'encrypted-copy': '[data-encrypted-copy]',
});

/** 欄の鍵 → ボタンの文字。 */
export const SETTINGS_PANEL_LABEL: Readonly<Record<SettingsPanelKey, string>> = Object.freeze({
  'record-encryption': '「業務記録の暗号化」を開く',
  'encrypted-copy': '「暗号化した控え」を開く',
});

/** 診断の項目 id → 直す欄。載っていない項目は送り先が無い。 */
const FIX_TARGET: Readonly<Record<string, SettingsPanelKey>> = Object.freeze({
  encryption: 'record-encryption',
  integrity: 'record-encryption',
  'backup-configured': 'encrypted-copy',
  'backup-fresh': 'encrypted-copy',
  'backup-encrypted': 'encrypted-copy',
});

/** 診断の項目を直す設定の欄 (無ければ null)。 */
export function securityFixTarget(checkId: string): SettingsPanelKey | null {
  return Object.hasOwn(FIX_TARGET, checkId) ? FIX_TARGET[checkId]! : null;
}

/** 移動の指示の `view` が設定画面の欄の鍵か。読めない鍵は無視する。 */
export function isSettingsPanelKey(v: unknown): v is SettingsPanelKey {
  return typeof v === 'string' && Object.hasOwn(SETTINGS_PANEL_SELECTOR, v);
}
